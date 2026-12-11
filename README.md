# Scalar Galaxy

This library provides convenient access to the Scalar Galaxy REST API from the command line.

The full API of this library can be found in [api.md](./api.md).

<br />

## Contents

- [Installation](#installation)
- [Usage](#usage)
- [API Reference](./api.md)
- [Authentication](#authentication)
- [Environments](#environments)
- [File Arguments](#file-arguments)
- [Shell Completion](#shell-completion)
- [Upgrading](#upgrading)
- [Manual Pages](#manual-pages)
- [Errors](#errors)
- [Client Options](#client-options)
- [Retries and Timeouts](#retries-and-timeouts)
- [Helpers](#helpers)
- [Logging](#logging)
- [Requirements](#requirements)

<br />

## Installation

```sh
# Install script — standalone binary for macOS and Linux, no Node.js required
curl -fsSL https://github.com/scalar/galaxy-cli/releases/latest/download/install.sh | bash
# Installs into ~/.local/bin and puts it on PATH; set GALAXY_INSTALL_DIR to choose another directory

# npm (requires Node.js)
npm install -g @scalar/galaxy-cli

# Homebrew — standalone binary, no Node.js required
brew install --cask scalar/galaxy-cli-tap/galaxy
# Had the `galaxy` formula installed? Run `brew uninstall --formula galaxy` before the install above.

# Direct download — standalone binary, no Node.js required
dir="$(mktemp -d)"
curl -fsSL "https://github.com/scalar/galaxy-cli/releases/latest/download/galaxy-$(uname -s | tr '[:upper:]' '[:lower:]')-$(uname -m | sed 's/x86_64/x64/;s/aarch64/arm64/').tar.gz" | tar xz -C "$dir" galaxy man
sudo mv "$dir/galaxy" /usr/local/bin/
sudo mkdir -p /usr/local/share/man/man1 && sudo cp "$dir"/man/*.1 /usr/local/share/man/man1/
rm -rf "$dir"

# Windows — download and extract galaxy-windows-x64.zip, then add it to PATH
# https://github.com/scalar/galaxy-cli/releases/latest/download/galaxy-windows-x64.zip
```

<br />

## Usage

```sh
galaxy [resource] [command] [flags]

galaxy planets list --limit '10' --offset '0'
```

Every command accepts the global flags below, so the examples that follow show only what is specific to them. They also leave out each credential the CLI can find on its own; see [Authentication](#authentication) to set one up.

See the [API reference](./api.md) for every available operation.

<br />

## Authentication

Sign in once with `galaxy login`, and every command uses the saved credential; in scripts and CI, set its environment variable instead. A command looks for its credential in its flag first, then in its environment variable, then in what `galaxy login` saved. The command examples in this README leave out each credential the CLI can find on its own, so set one up first.

```sh
# sign in once; later commands use the saved credential
galaxy login

# or set it in the environment, for scripts and CI
export BEARER_AUTH='...'

# or pass it on a single command
galaxy COMMAND --bearer-auth "$BEARER_AUTH"
```

### Signing in

`galaxy login` signs you in and saves the credential for later commands, so it does not have to be passed every time. It asks which sign-in method to use (bearer-auth, basic, api-key-header, api-key-query, api-key-cookie, oauth-client-credentials, oauth-password, open-id-connect); pass `--flow <name>` to pick one without being asked. Signing in is interactive, so a script or CI job passes the credential as a flag or an environment variable instead. It goes into your operating system's credential store — the Keychain on macOS, the system keyring on Linux, Credential Manager on Windows — and falls back to a file in your state directory, readable only by you, when no such store is available. Either way it is filed under the base URL it was captured for, so a credential saved for one host is never sent to another. Set `SCALAR_CREDENTIALS_FILE` to keep that file at another path. To sign in against another base URL, pass `--base-url <url>` or set `SCALAR_BASE_URL`; later commands use that credential whenever they call the same base URL. Both `login` and `logout` act on the environment selected with `--environment <name>` or `SCALAR_ENVIRONMENT`, so sign in to each environment you call. An OAuth access token is refreshed before it expires when the provider issued a refresh token, so a sign-in lasts as long as the provider lets that refresh token live. When a saved credential stops working, requests fail with an `Authentication failed` error that says to run `galaxy login` again.

```sh
galaxy login
galaxy login --flow bearer-auth
```

### Signing out

`galaxy logout` forgets the credential saved for the base URL a command would call now: the default, or the one `--base-url <url>` or `SCALAR_BASE_URL` names. `galaxy logout --all` forgets every saved credential, for every base URL. Without `--all`, `logout` forgets only the selected environment's credential. A credential passed with a flag or set in the environment is never saved, so `logout` leaves it alone and it keeps working; unset the variable to stop using it.

```sh
galaxy logout
galaxy logout --all
```

### Flags and environment variables

Every command accepts these flags. A credential that names an environment variable is read from it when its flag is not passed.

| Option | Type | Default | Description |
| --- | --- | --- | --- |
| `--bearer-auth` | `<value>` | - | JWT Bearer token authentication Defaults to BEARER_AUTH. |
| `--basic-auth-username` | `<value>` | - | Basic HTTP authentication Defaults to BASIC_AUTH_USERNAME. |
| `--basic-auth-password` | `<value>` | - | Basic HTTP authentication Defaults to BASIC_AUTH_PASSWORD. |
| `--api-key-header` | `<value>` | - | API key request header Defaults to API_KEY_HEADER. |
| `--api-key-query` | `<value>` | - | API key query parameter Defaults to API_KEY_QUERY. |
| `--api-key-cookie` | `<value>` | - | API key browser cookie Defaults to API_KEY_COOKIE. |
| `--o-auth2` | `<value>` | - | OAuth 2.0 authentication Defaults to SCALAR_O_AUTH2. |
| `--open-id-connect` | `<value>` | - | OpenID Connect Authentication Defaults to SCALAR_OPEN_ID_CONNECT. |

Declared schemes:

- `bearerAuth` bearer token
- `basicAuth` basic authentication
- `apiKeyHeader` API key in header `X-API-Key`
- `apiKeyQuery` API key in query `api_key`
- `apiKeyCookie` API key in cookie `api_key`
- `oAuth2` OAuth2/OpenID Connect
- `openIdConnect` OAuth2/OpenID Connect

<br />

## Environments

This API declares more than one environment. Pass `--environment <name>` to any command to choose one, or leave it off for `production`. `--base-url` sets a URL directly and cannot be combined with it, since each names where the request goes. `galaxy environments` prints the list for reading and takes `--format json` for parsing. Set `SCALAR_ENVIRONMENT` to choose one for every command in a shell; `--environment` and `--base-url` both take precedence over it, and it cannot be set together with the base URL environment variable.

- `production` — `https://galaxy.scalar.com` (default)
- `void` — `https://void.scalar.com/`

```sh
# read them; --format json when a script is parsing
galaxy environments

# call an endpoint against one
galaxy --environment production COMMAND
```

<br />

## File Arguments

Any command flag or credential reads its value from a file when the value begins with `@`, so a body field holding a whole document does not have to survive shell quoting. `@file://` always sends the file as text and `@data://` always sends it base64-encoded; a bare `@` lets the file decide. A flag that uploads a file takes its path with or without the `@`. Escape a literal value that begins with `@` as `\@`. The global options (`--base-url`, `--timeout`, `--format` and the rest) are read exactly as written. Object-array flags accept a JSON object per occurrence or a whole JSON array. Repeated arrays and objects concatenate in order. A file may contain either form. Pipe a bare JSON array on stdin for a whole-array body, or a JSON object keyed by input names for other inputs. Explicit flags override stdin. Required inputs are checked after merging, before any request. A string in piped JSON or YAML that begins with `@` names a file too, sent as its text (base64 for a binary file) whatever the field's type; an upload field streams the file as its flag does, and a path parameter is never read. See the warning below. Automatic stdin detection waits up to 25 ms for the first bytes, then reads through EOF. Pass `--stdin` to wait for a delayed producer. An open pipe with no input otherwise counts as absent. For a required object body with only optional properties, `{}` explicitly supplies an empty body; stdin containing only query/header inputs also supplies an empty body. Optional bodies remain absent when stdin contains only query/header inputs. A boolean flag on its own sends `true`; give its value after `=` to send `false` (`--FLAG=false`, or `0`, `f`, `F`, `FALSE`, `False`). A flag whose field accepts null sends `null` for the bare word `null` (`--FLAG null`, or `--FLAG=null` for a boolean), as an empty value in a query string. Every value is checked against its field's type before any request: a number must be finite, an integer whole and within JavaScript's safe range, an object flag takes a JSON or YAML object, and a dotted flag for a list field (`--FILTER.LIST`) takes a JSON or YAML list; a repeatable list flag takes one item per occurrence, checked against the item type, and one whose field accepts null also takes a whole JSON or YAML list in an occurrence (`--FLAG '[a, b]'`). A value that does not fit exits 2.

```sh
galaxy COMMAND --FLAG @./body.json
galaxy COMMAND --FLAG @file://./notes.txt
galaxy COMMAND --FLAG @data://./logo.png
galaxy COMMAND --FLAG '\@not-a-file'
galaxy COMMAND --OBJECT_ARRAY_FLAG '[{"id":"a"},{"id":"b"}]'
galaxy COMMAND --OBJECT_ARRAY_FLAG '{"id":"a"}' --OBJECT_ARRAY_FLAG '{"id":"b"}'
galaxy COMMAND --BOOLEAN_FLAG=false
galaxy COMMAND --NULLABLE_FLAG null
cat ./body.json | galaxy COMMAND
cat ./body.json | galaxy COMMAND --stdin
curl -s https://example.com/input.json | galaxy COMMAND --no-stdin-files
```

> [!WARNING]
> Piped JSON or YAML is trusted like the command line: a `@` value in it reads a local file into the
> request. Before piping data you did not write (a downloaded file, an API response, model output),
> pass `--no-stdin-files` so every piped value is sent as text, or escape its `@` values as `\@`.
> Only regular files are read from piped input.

<br />

## Shell Completion

`galaxy completion <shell>` prints a completion script for bash, zsh, fish, and pwsh. Add the matching line to your shell startup file to complete commands, subcommands, and flags with Tab. If you switched from another build of this command, regenerate any completion script you saved from it.

```sh
# bash (~/.bashrc)
eval "$(galaxy completion bash)"

# zsh (~/.zshrc)
eval "$(galaxy completion zsh)"

# fish (~/.config/fish/config.fish)
galaxy completion fish | source

# PowerShell ($PROFILE)
galaxy completion pwsh | Out-String | Invoke-Expression
```

<br />

## Upgrading

`galaxy upgrade` installs the latest release. When galaxy was installed through a package manager — Homebrew or npm — it runs that manager's own upgrade instead of replacing files the manager owns. An install made by the install script is replaced in place, with no `sudo`; running the script again does the same. `galaxy upgrade --check` reports the latest version without installing it, and `galaxy uninstall` says how to remove this installation. galaxy also checks the npm registry for an npm install, and GitHub Releases for a standalone executable for a newer release at most once a day, and mentions it on stderr when one exists. An npm install is compared against `npm_config_registry` (or `NPM_CONFIG_REGISTRY`) when that is set, and registry.npmjs.org otherwise; `.npmrc` is not read, so export one of these to use a mirror. The notice names the global install command of the client that installed it. An `npx`, `bunx` or `pnpm dlx` run has nothing installed to upgrade. The check is skipped entirely when output is redirected, when `CI` is set, and under `sudo`; set `GALAXY_NO_UPDATE_NOTIFIER` or `NO_UPDATE_NOTIFIER` to turn it off everywhere.

```sh
galaxy upgrade --check
galaxy upgrade

# Never check for a newer release
export GALAXY_NO_UPDATE_NOTIFIER=1
```

<br />

## Manual Pages

Installing the package globally also installs man pages. `man galaxy` lists every command, and each command has its own page named after the command with spaces and `:` replaced by `-`. `galaxy @manpages -o <dir>` writes the same pages, gzipped, into `<dir>/man1/` for packaging.

```sh
man galaxy
man galaxy-<resource>-<command>
```

<br />

## Errors

Failed requests print a structured error to standard error and exit with a status that identifies the failure class. The error body carries the API's own `message` plus a stable `code`, the HTTP `status`, the `requestId`, and — where one applies — an actionable `hint`. When the API answered with a JSON error payload, its parsed form is under `body`, so structured details such as an API-specific error code or field errors can be read without parsing `message`. Usage errors (exit `2`) are reported as a plain message instead, since no request was made. Exit statuses: `0` success, `1` `error`, `2` `usage`, `10` `auth-failed`, `11` `not-found`, `12` `rate-limited`, `13` `client-error`, `14` `server-error`, `15` `connection-error`.

Documented error statuses: `400`, `401`, `403`, `404`, `409`, `422`, `429`.

<br />

## Client Options

Configure the generated client by setting any of these options when you create it.

| Option | Type | Default | Description |
| --- | --- | --- | --- |
| `--base-url` | `<url>` | - | Override the base URL for API requests. |
| `--timeout` | `<ms>` | - | Request timeout in milliseconds. |
| `--max-retries` | `<count>` | - | Number of retries for retryable failures. |
| `--debug` | `flag` | - | Enable SDK debug logging. |
| `--stdin` | `flag` | - | Read JSON/YAML from stdin through EOF, waiting for delayed input. |
| `--no-stdin-files` | `flag` | - | Send @ values in piped JSON/YAML as text instead of reading files. |
| `--environment` | `<name>` | `production` | Named environment to target: production, void (can also be set with SCALAR_ENVIRONMENT env var). Cannot be combined with `--base-url`. |

<br />

## Retries and Timeouts

Generated clients support request timeouts and retry temporary failures such as network errors, 408, 409, 429, and 5xx responses. Retry delays honor `Retry-After` headers when present. Tune the retry and timeout client options shown above, or override them per request.

<br />

## Helpers

- `--format <format>` — output format: `auto`, `json`, `jsonl`, `pretty`, `raw`, `toon`, or `yaml`.
- `--format-error <format>` — error output format: `auto`, `json`, `jsonl`, `pretty`, `raw`, `toon`, or `yaml`.
- `--format pretty` — output for reading in a terminal: a list of objects as a table with a column per field, its widest columns cut to fit the terminal, and anything else as a key/value card whose values wrap to fit. A list that only fits by cutting a column below ten characters prints as the card too. Cards stay unwrapped and table columns stay uncut when output is redirected.
- `--format-error pretty` — error output for reading in a terminal: `[ERROR]` and the message, then a `Hint:` line when there is advice, then the HTTP status and request id when the error carries them, in place of the structured error. Usage errors print the same way.
- `--format toon` — token-efficient structured output for AI agents; uniform lists collapse into one header plus a row per item, with a definitive item count.
- `--format raw` — for a command that returns one JSON or text response, the body exactly as the server sent it, byte for byte when piped; streaming, WebSocket and signed-upload commands print their usual output. A command that writes bytes (a download, a command whose response is binary, or a signed upload whose confirm step answers with a file) refuses a typed `--format raw`, as it refuses any typed `--format`, and writes its bytes as usual when `raw` is the configured default. With `--transform`, the selected value as compact JSON (a string from a JSON body keeps its quotes unless `-r` is given). Format names are matched ignoring case.
- `--transform <path>` and `--transform-error <path>` — transform data/error output with a [GJSON path](https://github.com/tidwall/gjson/blob/master/SYNTAX.md), such as `data.#.name` or `data.#(id=="b").name`. A path that selects nothing prints the whole value (an all-match query or a projection still prints `[]`). An unknown `@modifier` is refused before the request is sent; write `\@name` for a key that starts with `@`. `@pretty` and `@ugly` change no layout, since `--format` decides it; `@pretty`'s `sortKeys` option still sorts object keys.
- `--raw-output`, `-r` — print transformed string values without JSON quotes.
- `--max-items <count>` — bound iterator, streaming, and WebSocket command output.
- `--no-input` — never prompt: a command that would ask fails instead, the same as it does without a terminal. Every command and group accepts it, before or after any subcommand, so a script can append it to any command line. The `help` command is the exception: it takes the flag only after the command it describes (`help <command> --no-input`).
- Errors carry a stable `code` and an actionable `hint` beside the API's own message, and each failure class exits with its own status: `1` `error`, `2` `usage`, `10` `auth-failed`, `11` `not-found`, `12` `rate-limited`, `13` `client-error`, `14` `server-error`, `15` `connection-error`.

<br />

## Logging

- Pass `--debug` to any command to enable SDK debug logging on stderr.

<br />

## Requirements

- Node.js 20 or newer — for the npm install only; the standalone binaries bundle their own runtime.

Powered by Scalar.
