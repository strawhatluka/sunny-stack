/**
 * Operational alerts as GitHub issues on the site's repo.
 *
 * Requires ALERTS_GITHUB_TOKEN (fine-grained PAT with Issues: write on the
 * repo) and ALERTS_GITHUB_REPO ("owner/repo"). Alerts are de-duplicated by
 * exact title against open issues, so a weekly cron re-raising the same
 * problem doesn't open a new issue each run.
 *
 * Never put secrets or token values in an alert title or body.
 */

export interface Alert {
  title: string;
  body: string;
}

export type AlertResult = "created" | "exists" | "not-configured" | "failed";

const GITHUB_API = "https://api.github.com";
const ALERT_LABEL = "token-alert";

interface GitHubIssue {
  title: string;
  pull_request?: unknown;
}

export async function raiseAlert(alert: Alert): Promise<AlertResult> {
  const token = process.env.ALERTS_GITHUB_TOKEN;
  const repo = process.env.ALERTS_GITHUB_REPO;

  if (!token || !repo || !/^[\w.-]+\/[\w.-]+$/.test(repo)) {
    console.warn(
      "[alerts] Alerting not configured; alert not sent:",
      alert.title,
    );
    return "not-configured";
  }

  const headers = {
    Authorization: `Bearer ${token}`,
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
  };

  try {
    const listRes = await fetch(
      `${GITHUB_API}/repos/${repo}/issues?state=open&per_page=100`,
      { headers, cache: "no-store" },
    );
    if (!listRes.ok) {
      console.error("[alerts] Listing issues failed:", listRes.status);
      return "failed";
    }

    const open = (await listRes.json()) as GitHubIssue[];
    // The issues endpoint also returns pull requests; only real issues count.
    if (open.some((i) => !i.pull_request && i.title === alert.title)) {
      return "exists";
    }

    const createRes = await fetch(`${GITHUB_API}/repos/${repo}/issues`, {
      method: "POST",
      headers,
      cache: "no-store",
      body: JSON.stringify({
        title: alert.title,
        body: alert.body,
        labels: [ALERT_LABEL],
      }),
    });
    if (!createRes.ok) {
      console.error("[alerts] Creating issue failed:", createRes.status);
      return "failed";
    }
    return "created";
  } catch (error) {
    console.error(
      "[alerts] Request failed:",
      error instanceof Error ? error.message : "unknown error",
    );
    return "failed";
  }
}
