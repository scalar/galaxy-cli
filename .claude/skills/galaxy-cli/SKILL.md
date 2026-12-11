---
name: galaxy-cli
description: "Operate the `galaxy` CLI to call Scalar Galaxy API through the `planets`, `celestial-bodies` and `authentication` command groups. Use when a task involves Scalar Galaxy API or the `galaxy` command."
---

# Scalar Galaxy CLI

`galaxy` is the command-line interface to Scalar Galaxy API, published to npm as `@scalar/galaxy-cli`. Run its commands instead of hand-writing HTTP requests to the API.

## Install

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

## Authentication

Set a credential in the environment; every command that calls the API reads it from there, so it never has to appear on the command line. The flag beside each variable overrides it for a single command:

- `BEARER_AUTH` (flag: `--bearer-auth`) — JWT Bearer token authentication
- `BASIC_AUTH_USERNAME` (flag: `--basic-auth-username`) — Basic HTTP authentication
- `BASIC_AUTH_PASSWORD` (flag: `--basic-auth-password`) — Basic HTTP authentication
- `API_KEY_HEADER` (flag: `--api-key-header`) — API key request header
- `API_KEY_QUERY` (flag: `--api-key-query`) — API key query parameter
- `API_KEY_COOKIE` (flag: `--api-key-cookie`) — API key browser cookie
- `SCALAR_O_AUTH2` (flag: `--o-auth2`) — OAuth 2.0 authentication
- `SCALAR_OPEN_ID_CONNECT` (flag: `--open-id-connect`) — OpenID Connect Authentication

Prefer the variable to the flag: a value passed on the command line is visible in the process list while the command runs and stays in shell history and transcripts afterwards.

A person at a terminal can run `galaxy login` once instead, which signs in and saves the credential for later commands. It goes into your operating system's credential store — the Keychain on macOS, the system keyring on Linux, Credential Manager on Windows — and falls back to a file in your state directory, readable only by you, when no such store is available. Either way it is filed under the base URL it was captured for, so a credential saved for one host is never sent to another. `galaxy logout` forgets it. A credential passed with a flag, or set in the environment, still takes precedence over a saved one. Saved credentials are kept per environment, chosen with `--environment <name>` or `SCALAR_ENVIRONMENT`.

Do not run `galaxy login` from a script or an agent: a flow that reads a credential refuses a non-terminal stdin outright, and a browser or device flow waits for a person to finish signing in elsewhere before it gives up. Set the environment variable instead.

## Running commands

```sh
galaxy [resource] [command] [flags]

galaxy planets list --limit '10' --offset '0'
```

Command and flag names are generated from the API description — do not guess them. Run `galaxy <resource> --help`, or look the command up in [api.md](../../../api.md), before running one.

- This API has more than one environment: pass `--environment <name>` (default `production`) or set `SCALAR_ENVIRONMENT`, and run `galaxy environments` to list them.
- On the commands generated from the API, a flag or credential whose value begins with `@` is read from a file (`--FLAG @./body.json`), and a JSON object of inputs can be piped on stdin instead of passed as flags. A piped key that no flag declares is sent in the request body; a command that sends no body leaves it out. The global options (`--base-url`, `--format` and the rest) are read exactly as written.
- A string in piped input that begins with `@` is read from a local file too. When you pipe content you did not write yourself (a fetched page, an API response, a file from elsewhere), pass `--no-stdin-files` so every piped value is sent as text.

## Scripting and agents

- Pass `--format toon` for token-efficient structured output: a uniform list collapses into one header plus a row per item, with a definitive `[N]` count. Use `--format json` when the output is fed to a JSON parser.
- Use `--max-items <count>` to bound paginated, streaming, and WebSocket commands before they fill the context, and `--transform <path>` (GJSON syntax, such as `data.#.id`) to keep only the fields you need.
- Endpoint commands never prompt, so they are safe to run non-interactively.
- Branch on the exit status rather than on stderr text: `0` success, `1` `error`, `2` `usage`, `10` `auth-failed`, `11` `not-found`, `12` `rate-limited`, `13` `client-error`, `14` `server-error`, `15` `connection-error`. A failed request repeats its class on stderr as a stable `code`, with a `hint` when there is a concrete next step; exit `2` is a plain message with no structured body, because the command never ran.
- A failed request prints a structured error to standard error — the API's `message`, a stable `code`, the HTTP `status`, the `requestId`, a `hint` where one applies, and the API's parsed JSON error under `body` — so pass `--format-error json` and read the fields rather than the text.
- Run `galaxy --help` or `galaxy <resource> --help` to discover commands and flags, and `man galaxy` for the full reference.

## Requirements

- Node.js 20 or newer — for the npm install only; the standalone binaries bundle their own runtime.

## Reference files

- [README.md](../../../README.md) — installation, every global flag, file arguments, and the rest of the CLI's documentation.
- [api.md](../../../api.md) — every API command with its flags and an example invocation.
- `man galaxy` — the installed manual, with a page per command.
