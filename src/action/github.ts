/** An issue or pull request comment, as the REST API returns it. */
export interface Comment {
  id: number;
  /** The GraphQL id, for reading who last edited it. */
  node_id: string;
  body: string;
  user: { login: string };
  created_at: string;
}

export interface PullRef {
  number: number;
  merge_commit_sha: string | null;
  merged_at: string | null;
}

export interface Issue {
  number: number;
  title: string;
  body: string | null;
  user: { login: string };
}

const PER_PAGE = 100;

/**
 * The few GitHub REST calls the Action makes, over an injected `fetch`.
 * The Action has no runtime dependencies, so this stands in for Octokit.
 */
export class GitHub {
  private readonly token: string;
  private readonly repo: string;
  private readonly fetchImpl: typeof fetch;
  private readonly api: string;

  constructor(token: string, repo: string, fetchImpl: typeof fetch, api = 'https://api.github.com') {
    this.token = token;
    this.repo = repo;
    this.fetchImpl = fetchImpl;
    this.api = api;
  }

  private call<T>(method: string, path: string, body?: object): Promise<T> {
    return this.request(method, `/repos/${this.repo}${path}`, body);
  }

  private async request<T>(method: string, full: string, body?: object): Promise<T> {
    const response = await this.fetchImpl(`${this.api}${full}`, {
      method,
      headers: {
        Authorization: `Bearer ${this.token}`,
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
        'Content-Type': 'application/json',
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    const text = await response.text();
    if (!response.ok) {
      let message = text;
      try {
        message = (JSON.parse(text) as { message: string }).message;
      } catch {
        // an HTML error page from a proxy: keep the text as it came
      }
      throw new Error(`GitHub API ${method} ${full}: ${response.status} ${message}`);
    }
    return JSON.parse(text) as T;
  }

  /** Every page of a list endpoint, 100 at a time, until a short page. */
  private async all<T>(path: string): Promise<T[]> {
    const items: T[] = [];
    const join = path.includes('?') ? '&' : '?';
    for (let page = 1; ; page++) {
      const batch = await this.call<T[]>('GET', `${path}${join}per_page=${PER_PAGE}&page=${page}`);
      items.push(...batch);
      if (batch.length < PER_PAGE) return items;
    }
  }

  listIssueComments(issue: number): Promise<Comment[]> {
    return this.all<Comment>(`/issues/${issue}/comments`);
  }

  createIssueComment(issue: number, body: string): Promise<Comment> {
    return this.call('POST', `/issues/${issue}/comments`, { body });
  }

  updateIssueComment(id: number, body: string): Promise<Comment> {
    return this.call('PATCH', `/issues/comments/${id}`, { body });
  }

  pullsForCommit(sha: string): Promise<PullRef[]> {
    return this.call('GET', `/commits/${sha}/pulls`);
  }

  /** Open issues only: the issues endpoint also returns pull requests. */
  async listOpenIssues(): Promise<Issue[]> {
    const items = await this.all<Issue & { pull_request?: object }>('/issues?state=open');
    return items.filter((item) => item.pull_request === undefined);
  }

  createIssue(title: string, body: string): Promise<Issue> {
    return this.call('POST', '/issues', { title, body });
  }

  updateIssue(number: number, body: string): Promise<Issue> {
    return this.call('PATCH', `/issues/${number}`, { body });
  }

  /**
   * Who last edited a comment, or undefined if nobody has. REST does not
   * say, and an author check alone would trust a bot comment a person
   * edited afterwards.
   */
  /**
   * Who last edited a comment, as REST names them. GraphQL drops a bot's
   * `[bot]` suffix (`github-actions`, typed Bot), which a user account
   * could otherwise match, so the suffix comes back from the type.
   */
  async commentEditor(nodeId: string): Promise<string | undefined> {
    const query = 'query($id: ID!) { node(id: $id) { ... on IssueComment { editor { login __typename } } } }';
    const result = await this.request<{
      data?: { node: { editor: { login: string; __typename: string } | null } };
      errors?: { message: string }[];
    }>('POST', '/graphql', { query, variables: { id: nodeId } });
    if (result.errors?.length) {
      throw new Error(`GitHub API POST /graphql: ${result.errors.map((e) => e.message).join('; ')}`);
    }
    const editor = result.data!.node.editor;
    if (!editor) return undefined;
    return editor.__typename === 'Bot' ? `${editor.login}[bot]` : editor.login;
  }

  async closeIssue(number: number, comment: string): Promise<void> {
    await this.createIssueComment(number, comment);
    await this.call('PATCH', `/issues/${number}`, { state: 'closed' });
  }
}
