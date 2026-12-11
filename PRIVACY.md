# Privacy Policy

**Last updated:** 2026-12-10

meta-cli is an open-source command-line tool. Each person who uses it creates and runs **their own Meta app**
and runs the tool on **their own computer**. This policy describes what the tool does with data. The person or
business operating a given Meta app (the "operator") is responsible for how they use the data they access with it.

## What data is accessed

When the operator runs a command, meta-cli calls the Meta Graph API on their behalf and can read:

- The operator's Facebook Pages and linked Instagram professional accounts (names, IDs, usernames).
- Conversations sent to those Pages and accounts on Messenger and Instagram Direct: message text, attachments,
  shared posts, story mentions and replies, and the sender's public name, username and ID.
- In later versions, posts and comments on those Pages and accounts.

## How it is used

Data is fetched only when the operator runs a command and is printed to the operator's terminal. It is used to
read and answer messages and manage the operator's own Pages and accounts.

## Storage

- meta-cli has **no server**. Nothing is sent to the authors of meta-cli or to any party other than Meta.
- Message content is **not stored** by meta-cli.
- The operator's app credentials and access tokens are stored only in a local configuration file on the
  operator's computer, readable only by the operator's user account.

## Sharing

meta-cli does not sell or share data. If the operator connects meta-cli to other software (for example an AI
assistant that helps draft replies), the data that software reads is processed by its provider under that
provider's terms, and the operator is responsible for that choice.

## Data deletion

- **Operators:** run `meta-cli auth logout` to delete the local credentials, and remove the app in Facebook under
  **Settings → Business integrations**.
- **People who sent messages to a Page or account:** meta-cli keeps no copy of your messages. To have data
  removed, contact the business you messaged; you can also delete your messages in Messenger or Instagram.
- Questions about this policy: open an issue at https://github.com/ArakakiAriel/meta-cli/issues.

## Changes

Changes to this policy are published in this file, with a new "Last updated" date.
