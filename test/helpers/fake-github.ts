import type { Comment, Issue, PullRef } from '../../src/action/github.ts';

export interface FakeGitHubCall {
  method: string;
  path: string;
  token: string;
  body?: Record<string, unknown>;
}

export interface FakeGitHubState {
  /** Issue (and pull request) number → its comments, oldest first. */
  comments: Map<number, Comment[]>;
  issues: (Issue & { state: 'open' | 'closed'; pull_request?: object })[];
  /** Commit sha → the pull requests GitHub associates with it. */
  pulls: Map<string, PullRef[]>;
  /**
   * Comment node id → the REST login that last edited it. GraphQL
   * answers as GitHub does: a bot without its `[bot]` suffix, typed Bot.
   */
  editors: Map<string, string>;
}

/**
 * An in-memory GitHub REST API covering the calls the Action makes:
 * issue comments, issues and the pull requests for a commit, with
 * page/per_page paging. Everything written is authored by `login`
 * (`github-actions[bot]`, the workflow token's identity, by default).
 * `status` makes every call answer with that status.
 */
export function fakeGitHub(options: { login?: string; status?: number } = {}) {
  const login = options.login ?? 'github-actions[bot]';
  const calls: FakeGitHubCall[] = [];
  const state: FakeGitHubState = { comments: new Map(), issues: [], pulls: new Map(), editors: new Map() };
  let next = 1;
  let clock = Date.parse('2026-12-01T00:00:00Z');
  const stamp = () => new Date((clock += 1000)).toISOString();
  const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status });

  const page = <T>(url: URL, items: T[]) => {
    const per = Number(url.searchParams.get('per_page') ?? 30);
    const n = Number(url.searchParams.get('page') ?? 1);
    return json(items.slice((n - 1) * per, n * per));
  };

  const fetchImpl = async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = new URL(String(input));
    const method = init.method ?? 'GET';
    const token = String((init.headers as Record<string, string>).Authorization).replace('Bearer ', '');
    const body = init.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : undefined;
    const path = url.pathname.replace(/^\/repos\/[^/]+\/[^/]+/, '');
    if (url.pathname === '/graphql') {
      calls.push({ method, path: '/graphql', token, ...(body ? { body } : {}) });
      if (options.status) return json({ message: 'refused' }, options.status);
      const id = String((body!.variables as { id: string }).id);
      const editor = state.editors.get(id);
      const bot = editor?.endsWith('[bot]');
      const login = bot ? editor!.slice(0, -'[bot]'.length) : editor;
      return json({ data: { node: { editor: editor ? { login, __typename: bot ? 'Bot' : 'User' } : null } } });
    }
    calls.push({ method, path: `${path}${url.search}`, token, ...(body ? { body } : {}) });
    if (options.status) return json({ message: 'refused' }, options.status);

    const comments = path.match(/^\/issues\/(\d+)\/comments$/);
    if (comments) {
      const list = state.comments.get(Number(comments[1])) ?? [];
      if (method === 'GET') return page(url, list);
      const id = next++;
      const comment: Comment = { id, node_id: `IC_${id}`, body: String(body!.body), user: { login }, created_at: stamp() };
      state.comments.set(Number(comments[1]), [...list, comment]);
      return json(comment, 201);
    }
    const comment = path.match(/^\/issues\/comments\/(\d+)$/);
    if (comment && method === 'PATCH') {
      for (const list of state.comments.values()) {
        const found = list.find((c) => c.id === Number(comment[1]));
        if (found) {
          found.body = String(body!.body);
          state.editors.set(found.node_id, login);
          return json(found);
        }
      }
      return json({ message: 'Not Found' }, 404);
    }
    if (path === '/issues' && method === 'GET') {
      return page(url, state.issues.filter((i) => i.state === (url.searchParams.get('state') ?? 'open')));
    }
    if (path === '/issues' && method === 'POST') {
      const issue = { number: next++, title: String(body!.title), body: String(body!.body), user: { login }, state: 'open' as const };
      state.issues.push(issue);
      return json(issue, 201);
    }
    const issue = path.match(/^\/issues\/(\d+)$/);
    if (issue && method === 'PATCH') {
      const found = state.issues.find((i) => i.number === Number(issue[1]));
      if (!found) return json({ message: 'Not Found' }, 404);
      Object.assign(found, body);
      return json(found);
    }
    const pulls = path.match(/^\/commits\/([0-9a-f]+)\/pulls$/);
    if (pulls && method === 'GET') return json(state.pulls.get(pulls[1]!) ?? []);
    return json({ message: 'Not Found' }, 404);
  };

  return { fetch: fetchImpl as typeof fetch, calls, state, login };
}
