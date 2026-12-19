import { describe, expect, it } from 'vitest';
import { GitHub } from '../../src/action/github.ts';
import { fakeGitHub } from '../helpers/fake-github.ts';

const REPO = 'example/zones';

describe('GitHub', () => {
  it('sends the token and API headers to the repository', async () => {
    let seen: { url: string; headers: Record<string, string> } | undefined;
    const fetchImpl = (async (input: string, init: RequestInit) => {
      seen = { url: String(input), headers: init.headers as Record<string, string> };
      return new Response('[]');
    }) as unknown as typeof fetch;
    await new GitHub('t0ken', REPO, fetchImpl).pullsForCommit('abc123');
    expect(seen).toEqual({
      url: 'https://api.github.com/repos/example/zones/commits/abc123/pulls',
      headers: {
        Authorization: 'Bearer t0ken',
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
        'Content-Type': 'application/json',
      },
    });
  });

  it('pages through comments until a short page', async () => {
    const gh = fakeGitHub();
    const api = new GitHub('t', REPO, gh.fetch);
    for (let i = 0; i < 101; i++) await api.createIssueComment(7, `c${i}`);
    const all = await api.listIssueComments(7);
    expect(all).toHaveLength(101);
    expect(all[100]!.body).toBe('c100');
    expect(gh.calls.filter((c) => c.method === 'GET').map((c) => c.path)).toEqual([
      '/issues/7/comments?per_page=100&page=1',
      '/issues/7/comments?per_page=100&page=2',
    ]);
  });

  it('updates a comment in place', async () => {
    const gh = fakeGitHub();
    const api = new GitHub('t', REPO, gh.fetch);
    const created = await api.createIssueComment(7, 'one');
    const updated = await api.updateIssueComment(created.id, 'two');
    expect(updated).toMatchObject({ id: created.id, body: 'two', user: { login: 'github-actions[bot]' } });
  });

  it('lists open issues without pull requests, and creates, updates and closes issues', async () => {
    const gh = fakeGitHub();
    const api = new GitHub('t', REPO, gh.fetch);
    gh.state.issues.push({ number: 90, title: 'a PR', body: null, user: { login: 'octocat' }, state: 'open', pull_request: {} });
    const issue = await api.createIssue('Zonekeeper: drift in example.com', 'body');
    await api.updateIssue(issue.number, 'newer');
    expect((await api.listOpenIssues()).map((i) => [i.number, i.body])).toEqual([[issue.number, 'newer']]);
    await api.closeIssue(issue.number, 'clean now');
    expect(await api.listOpenIssues()).toEqual([]);
    expect(gh.state.comments.get(issue.number)!.map((c) => c.body)).toEqual(['clean now']);
    expect(gh.calls).toContainEqual({ method: 'PATCH', path: `/issues/${issue.number}`, token: 't', body: { state: 'closed' } });
  });

  it('returns the pull requests for a commit', async () => {
    const gh = fakeGitHub();
    gh.state.pulls.set('abc', [{ number: 4, merge_commit_sha: 'abc', merged_at: '2026-12-01T00:00:00Z' }]);
    expect(await new GitHub('t', REPO, gh.fetch).pullsForCommit('abc')).toEqual([
      { number: 4, merge_commit_sha: 'abc', merged_at: '2026-12-01T00:00:00Z' },
    ]);
  });

  it('reads who last edited a comment, through GraphQL', async () => {
    const gh = fakeGitHub();
    const api = new GitHub('t', REPO, gh.fetch);
    const created = await api.createIssueComment(7, 'one');
    expect(await api.commentEditor(created.node_id)).toBeUndefined();
    await api.updateIssueComment(created.id, 'two');
    expect(await api.commentEditor(created.node_id)).toBe('github-actions[bot]');
    expect(gh.calls.at(-1)).toMatchObject({ method: 'POST', path: '/graphql', body: { variables: { id: created.node_id } } });
  });

  it('keeps a user who calls themselves github-actions apart from the bot', async () => {
    const gh = fakeGitHub();
    const api = new GitHub('t', REPO, gh.fetch);
    const created = await api.createIssueComment(7, 'one');
    gh.state.editors.set(created.node_id, 'github-actions');
    expect(await api.commentEditor(created.node_id)).toBe('github-actions');
  });

  it('fails on a GraphQL error', async () => {
    const fetchImpl = (async () => new Response(JSON.stringify({ errors: [{ message: 'Could not resolve to a node' }] }))) as unknown as typeof fetch;
    await expect(new GitHub('t', REPO, fetchImpl).commentEditor('IC_x')).rejects.toThrow(
      'GitHub API POST /graphql: Could not resolve to a node',
    );
  });

  it('names the call, the status and the message on an error', async () => {
    const api = new GitHub('t', REPO, fakeGitHub({ status: 403 }).fetch);
    await expect(api.createIssueComment(7, 'x')).rejects.toThrow(
      'GitHub API POST /repos/example/zones/issues/7/comments: 403 refused',
    );
  });

  it('copes with an error body that is not JSON', async () => {
    const fetchImpl = (async () => new Response('<html>bad gateway</html>', { status: 502 })) as unknown as typeof fetch;
    await expect(new GitHub('t', REPO, fetchImpl).listOpenIssues()).rejects.toThrow(
      'GitHub API GET /repos/example/zones/issues?state=open&per_page=100&page=1: 502 <html>bad gateway</html>',
    );
  });
});
