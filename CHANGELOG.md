# Changelog

All notable changes to this project are documented in this file.
The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- `auth setup`: stores your own Meta app credentials, exchanges a short-lived user token for a
  long-lived one and discovers your Pages and their linked Instagram professional accounts.
  Secrets are read from hidden prompts, environment variables or stdin, never from arguments.
  Warns about missing permissions and the features they block.
- `auth status`: token validity, expiry, data access expiry, and granted and missing permissions per feature.
- `auth logout`: deletes the local credentials.
- `accounts` and `accounts use`: list accounts and choose the default one.
- `inbox`: Messenger and Instagram conversations with cursor pagination.
- `thread`: messages of a conversation with direction, the 24-hour reply window and a message `type`
  (text, story mention, story reply, shared post, attachment, unsupported), since many Instagram
  messages have no text.
- JSON output with stable error codes and exit codes (0, 1, 2); third-party content is marked untrusted.
  `MESSAGES_ACCESS_DISABLED` explains how to allow DM access in the Instagram app.
- Secret masking in all output, `appsecret_proof` on every request, Graph API v26.0 by default.
- The config file and folder are restricted to the current user, including on Windows (where file
  modes are ignored and the folder's inherited permissions would otherwise apply).
