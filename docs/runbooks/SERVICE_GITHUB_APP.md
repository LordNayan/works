# Service GitHub App: operator runbook

How to give the platform a GitHub App of its own, so its GitHub calls no longer
share one person's hourly limit. It takes about fifteen minutes, and you need to
be an owner of the GitHub organizations involved.

> Companion to [Environment variables](../environment-variables.md#service-github-app).
> The GitHub App people install on their own accounts is a different one: see
> [Connect Integrations](../guides/connect-integrations.md#2-github).

## The short version

1. Create a GitHub App with the permissions listed below and no webhook.
2. Generate a private key.
3. Install the App on the organization that holds your customers' repositories,
   and on the one that holds your catalogs.
4. Set `EVER_WORKS_SERVICE_GITHUB_APP_ID` and
   `EVER_WORKS_SERVICE_GITHUB_APP_PRIVATE_KEY` on the Trigger.dev worker and on
   the API, and restart both.
5. Look for `Service GitHub App is in use for "<organization>"` in the logs.

Keep the personal tokens you have today. The platform goes back to them by itself
whenever the App cannot give a token.

## Why a second App

The platform makes GitHub calls of its own: it creates, clones, pushes and reads
the repositories of Works kept in Ever Works Git, and it reads the Agent, skill,
Organization, Work and App Blueprint catalogs. With a personal access token,
those calls share one limit of 5,000 an hour with everything else that person's
account does on GitHub. When the limit is spent, GitHub refuses the platform too.

An App has a limit for each organization it is installed on: at least 5,000 calls
an hour, more for an organization with many repositories or members.

The existing GitHub App cannot take this job well. People install it on their own
accounts, so each permission added for the platform would also be asked of them.

## 1. Create the App

Sign in to GitHub as an owner of the organization that should own the App.

1. Click your profile picture, then **Your organizations**.
2. Next to the organization, click **Settings**.
3. At the bottom of the left sidebar, click **Developer settings**, then
   **GitHub Apps**.
4. Click **New GitHub App** and fill in the form:

| Field                                       | Value                                                                                                                                                   |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **GitHub App name**                         | A free name of at most 34 characters, for example `<your platform> service`. It appears as the author of what the platform does, with `[bot]` after it. |
| **Homepage URL**                            | Your platform's address.                                                                                                                                |
| **Callback URL**                            | Leave empty. Nobody signs in with this App.                                                                                                             |
| **Webhook → Active**                        | Turn it off. The platform receives nothing through this App, so it needs no URL, no secret and no events.                                               |
| **Where can this GitHub App be installed?** | **Any account** when you install it on two organizations, else **Only on this account**.                                                                |

"Any account" does not open your repositories to anyone. If a stranger installs
the App, the App can reach their repositories, and they get no access to yours.

### Repository permissions

Set these and leave everything else on **No access**. No organization permission
and no account permission is needed.

| Permission          | Access         | Why                                                                                                                   |
| ------------------- | -------------- | --------------------------------------------------------------------------------------------------------------------- |
| **Administration**  | Read and write | Creates a Work's repositories, changes their description, visibility and topics, and deletes them when the Work goes. |
| **Contents**        | Read and write | Clones, reads files, commits, pushes, and creates or deletes branches.                                                |
| **Workflows**       | Read and write | A website template carries files under `.github/workflows`. Without this, GitHub refuses the push that contains them. |
| **Pull requests**   | Read and write | Opens, reads, comments on, merges and closes a Work's pull requests.                                                  |
| **Actions**         | Read and write | Reads the result of workflow runs, and switches a workflow on or off.                                                 |
| **Checks**          | Read-only      | Reads whether the checks of a pull request passed.                                                                    |
| **Commit statuses** | Read-only      | The same for tools that report a status instead of a check.                                                           |
| **Webhooks**        | Read and write | Adds and removes the webhook that tells the platform about changes in a Work's repository.                            |
| **Metadata**        | Read-only      | GitHub adds it by itself.                                                                                             |

Click **Create GitHub App**. The next page shows the **App ID**, a number. Copy
it: it is the value of `EVER_WORKS_SERVICE_GITHUB_APP_ID`. It is not the Client
ID.

## 2. Generate a private key

1. On the App's page, open **Credentials**, then **Key pairs**. On an older
   layout it is **General**, then **Private keys** at the bottom.
2. Click **New key** (older layout: **Generate a private key**). Your browser
   downloads a `.pem` file.

The file is the value of `EVER_WORKS_SERVICE_GITHUB_APP_PRIVATE_KEY`, from the
`BEGIN` line to the `END` line. GitHub does not keep a copy. Put it in your secret
store, then delete the download. Whoever holds this file can act as the App on
every organization it is installed on.

## 3. Install it

On the App's page, click **Install App** in the left sidebar, then **Install** next
to the organization.

| Organization                                                                        | Repository access            | Why                                                                                                                        |
| ----------------------------------------------------------------------------------- | ---------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| The one in `EVER_WORKS_CUSTOMERS_GITHUB_ORG`                                        | **All repositories**         | Every new Work gets new repositories there. With a fixed list, the App could not reach a repository somebody else creates. |
| The one with your catalogs (`ever-works`, unless you changed the catalog variables) | **Only select repositories** | Select the catalog repositories. The App only reads them.                                                                  |

If you use [the switch for administrators' Works](#optional-works-of-platform-administrators),
choose **All repositories** on those organizations too.

There is no installation number to copy. The platform finds the installation of
each organization by itself.

## 4. Set the values

| Name                                        | Value                                                                                     |
| ------------------------------------------- | ----------------------------------------------------------------------------------------- |
| `EVER_WORKS_SERVICE_GITHUB_APP_ID`          | The App ID from step 1.                                                                   |
| `EVER_WORKS_SERVICE_GITHUB_APP_PRIVATE_KEY` | The whole `.pem` file. Where a value must fit on one line, write each line break as `\n`. |

Set both names in both places:

1. **The Trigger.dev worker**, in the environment-variable store of the project. Most
   repository work runs there. With the API alone set, that work stays on the
   personal token.
2. **The API**, then restart it.

The web app does not need them and should not have them.

`PLUGIN_SECRET_ENCRYPTION_KEY` should be the same in the API and the worker, as it is
for plugin settings. The two then share one token. Without it they still work, and
each process requests its own.

## 5. Check that it works

1. Create a small Work stored in Ever Works Git. Opening a catalog works too, once its
   list, kept for an hour, has run out.
2. Look in the logs of the API and of the worker run for one line per organization:

    ```text
    Service GitHub App is in use for "<organization>".
    ```

3. In the organization that holds the new Work, open its repository. A pull request
   the platform opens there is now by `<your app name>[bot]`.

When something is missing, the platform keeps working on the personal token and
writes one warning per organization:

| The warning says                                                 | What to do                                                                                                 |
| ---------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `half configured`                                                | One of the two values is missing in that process.                                                          |
| `it is not installed on this organization`                       | Do step 3 for that organization. The platform looks again after ten minutes.                               |
| `its installation is suspended`                                  | Open the organization's **Settings → GitHub Apps**, click **Configure** next to the App, and unsuspend it. |
| `its private key cannot be read`                                 | The value is not the whole `.pem` file, or its line breaks were lost.                                      |
| `GitHub answered 401`                                            | The App ID and the key belong to different Apps, the key was deleted, or the server's clock is wrong.      |
| `GitHub answered 500` (or another 5xx), `did not answer in time` | GitHub has a problem. The platform tries again after a minute.                                             |

A call that fails with `Resource not accessible by integration` means the App has a
token and lacks a permission. Add it on the App's **Permissions & events** page, then
accept the change on each organization. Until an owner accepts, the old permissions
apply.

## What stays on a personal token

Keep the personal tokens set. These calls cannot use the App:

- **Calls that act as a user**, such as listing the organizations of an account. GitHub
  refuses an App's token for them.
- **Calls that span two organizations**, such as creating a repository from a template
  in another one. An App's token reaches one organization.
- **Container images.** GitHub's registry asks for a classic personal token.
- **The token handed to a deployed site.** It has to live longer than an hour. The
  [site token broker](WORK_RUNTIME_ENV.md) is the App-based way for sites.

A customer's own GitHub connection is never replaced by this App.

## Optional: Works of platform administrators

A Work that a platform administrator keeps in one of your own organizations is not
stored in Ever Works Git. The platform reaches its repositories with the
administrator's own GitHub connection, which counts against that person's 5,000 calls.

To run those Works on the App as well, name the organizations, separated by commas:

```text
EVER_WORKS_SERVICE_GITHUB_APP_ADMIN_WORK_ORGS=your-organization
```

It is off while the variable is empty. It applies only when the Work belongs to a
platform administrator, the call runs for that administrator, and the repository is in
a named organization. Set it in the API and the worker. Pull requests of those Works are
then opened by the App's bot and no longer by the administrator.

## Replace the key

1. Generate a second key as in step 2. Both keys work.
2. Put the new one in the worker and the API, and restart both.
3. Check the log line from step 5, then delete the old key on the App's page.

## Switch it off

1. Remove both values from the API and from the worker, and restart both. The platform
   is back on the personal tokens, exactly as before the App existed.
2. Then uninstall the App, if you want it gone: the organization's **Settings → GitHub
   Apps → Configure → Uninstall**.

Keep this order. The platform holds a token for up to fifty minutes. If you uninstall
first, GitHub refuses that token at once, and calls fail until it runs out.
