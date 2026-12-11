// File generated from our OpenAPI spec by Scalar. See README.md for details.

import {
  accessSync,
  constants as fsConstants,
  createReadStream,
  mkdirSync,
  readFileSync,
  readSync,
  realpathSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { basename, delimiter as pathDelimiter, dirname, isAbsolute, join } from 'node:path';
import { stdin as processStdin, stdout as processStdout } from 'node:process';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

import as from 'ansis';
import { Command, Option } from 'commander';
import { parse as parseYaml, stringify as stringifyYaml } from 'yaml';

import { type ContextAgentGuide, addContextCommand, markCommand, markUnmarkedCommands } from './context.js';
import { listRow } from './list';
import { setNoInput } from './prompt';
import { getPath, transformPathProblem } from './gjson';
import { encodeToon } from './toon.js';
import { takeWarnings } from './credentials';
import { type CliAuthDefinition, UsageError, runLogin, runLogout, storedCredentials } from './login';
import { redactUrl } from '../sdk/internal/utils/log';

const LOGIN_COMMAND = 'galaxy login';

// The sign-in command for the environment a request targeted.
const loginCommandFor = (environment: string | undefined): string => {
  if (environment === undefined) return LOGIN_COMMAND;
  const word = /^[A-Za-z0-9._-]+$/u.test(environment) ? environment : shellQuote(environment);
  return LOGIN_COMMAND + ' --environment ' + word;
};

// Quotes one word for a POSIX shell so it reaches the command exactly as written.
// biome-ignore lint/suspicious/noControlCharactersInRegex: dropping control characters is the point.
const shellQuote = (value: string): string =>
  "'" + value.replace(/[\u0000-\u0008\u000B-\u001F\u007F-\u009F]/gu, '').replace(/'/gu, "'\\''") + "'";

type OutputFormat = 'auto' | 'json' | 'jsonl' | 'pretty' | 'raw' | 'toon' | 'yaml';

export type CliValueKind =
  | 'string'
  | 'number'
  | 'integer'
  | 'boolean'
  | 'object'
  | 'array'
  | 'unknown'
  | 'file';

export type CliFlagDefinition = {
  readonly name: string;
  readonly optionKey: string;
  readonly paramKey: string;
  readonly location: 'path' | 'query' | 'header' | 'cookie' | 'body';
  readonly required: boolean;
  readonly description?: string;
  readonly valueKind: CliValueKind;
  // Array-valued flag accepted as a repeatable singular switch (`--status a --status b`).
  readonly repeatable?: boolean;
  // Set when the flag's schema admits null: a bare `null` sends null rather than the text. On an
  // array flag a single `null` occurrence denotes the array itself, not one array item.
  readonly nullable?: true;
  // Value kind of one occurrence of a repeatable flag, so `--tag ''` stays an empty string rather
  // than parsing as YAML `null`, and a string id is not read as a number.
  readonly itemKind?: CliValueKind;
  // Wire-property path under the parent param for dotted leaf flags (e.g. `--address.city`).
  readonly objectPath?: readonly string[];
  // Set on a dotted leaf of an array-of-objects param, whose `objectPath` is a field of one item.
  readonly arrayItem?: true;
  // Set on the array-of-objects flag those item flags fill.
  readonly arrayItemParent?: true;
  // For a positional, the `--<name>` spelling it is also accepted under. Absent when the name is
  // already taken, in which case `optionKey` belongs to whatever took it and must not be read.
  readonly flagName?: string;
};

export type CliCommandDefinition = {
  readonly resourcePath: readonly string[];
  readonly commandPath: readonly string[];
  readonly methodName: string;
  readonly summary?: string;
  readonly description?: string;
  readonly transport: 'http' | 'websocket';
  readonly streaming?: 'sse' | 'jsonl';
  readonly iterable: boolean;
  readonly callShape: 'options' | 'params' | 'body';
  readonly authClientKeyRequirements: readonly (readonly string[])[];
  // Set when the groups are one per scheme because the document records no requirement: every
  // credential present is sent. Absent, a credential outside the group the request picks is
  // withheld where it would overwrite one inside it, or wherever it lands with `authSendsSelected`.
  readonly authSendsEvery?: true;
  // Set when the client sends only the alternative it selects: every credential outside the one
  // picked here is withheld, wherever it lands, so the client selects the same one.
  readonly authSendsSelected?: true;
  // Param key of a body blob that is forwarded bare or spread into params, depending on callShape.
  readonly bodyParamKey?: string;
  // Required even when every declared body property is optional.
  readonly bodyRequired?: true;
  // The operation declares no request body: a piped key no flag declares is dropped, not sent as a query parameter.
  readonly bodyless?: true;
  readonly positional: readonly CliFlagDefinition[];
  readonly flags: readonly CliFlagDefinition[];
};

export type CliCommandGroup = {
  readonly commandPath: readonly string[];
  readonly description?: string;
};

export type CliClientOptionDefinition = {
  readonly clientKey: string;
  readonly sdkKey: string;
  readonly name: string;
  readonly optionKey: string;
  readonly env?: string;
  readonly description?: string;
  readonly auth: boolean;
  // Where a credential lands (`header:<name>`, `query:<name>`, `cookie:<name>`); credentials only.
  readonly authLocation?: string;
  // Documented in --help only. Deliberately NOT registered as a Commander default: a default
  // would make the flag always look explicitly set, and the forwarded value would shadow the
  // environment variable the SDK reads before falling back to this same default itself.
  readonly defaultValue?: string;
};

export type CliEnvironment = {
  readonly name: string;
  readonly url: string;
};

// What `--environment` draws on: every configured environment plus the one a bare invocation
// targets. An empty list means neither the flag nor the `environments` command is registered.
type EnvironmentSelection = {
  readonly environments: readonly CliEnvironment[];
  readonly defaultEnvironment: string | undefined;
  readonly environmentEnv: string | undefined;
  readonly baseUrlEnv: string | undefined;
};

export type CreateProgramOptions = {
  readonly SDK: new (...args: any[]) => unknown;
  readonly binaryName: string;
  readonly version: string;
  readonly description: string;
  readonly defaultFormat: OutputFormat;
  readonly defaultErrorFormat: OutputFormat;
  readonly clientOptions: readonly CliClientOptionDefinition[];
  readonly commands: readonly CliCommandDefinition[];
  // What `context` prints beside the tree for an agent: how to run unattended, how to
  // authenticate, where errors go, and the exit statuses. Generated with the README and SKILL.md.
  readonly agentGuide: ContextAgentGuide;
  // Descriptions for the resource-shaped parents commands hang under. Only described groups are
  // listed; Commander already creates an undescribed parent implicitly.
  readonly groups?: readonly CliCommandGroup[];
  // Completion script per shell, generated alongside the command table. Absent when the SDK
  // config disables shell completions, in which case no `completion` command is registered.
  readonly completions?: Readonly<Record<string, string>>;
  // File names of the man pages the package ships (`widget.1`, `widget-widgets-list.1`), which the
  // hidden `@manpages` command copies out. Only these names are ever written.
  readonly manPages?: readonly string[];
  // Named environments this API declares, in the order the embedded SDK resolves them. Absent
  // when fewer than two are configured, in which case neither `--environment` nor the
  // `environments` command is registered and the SDK's constant base URL is the only one.
  readonly environments?: readonly CliEnvironment[];
  // The environment a bare invocation targets, which is also the one the embedded SDK falls back
  // to. Carried rather than taken as `environments[0]` so both agree by construction.
  readonly defaultEnvironment?: string;
  // Environment variable that selects an environment the way the flag does, and the embedded
  // SDK's own base-URL variable, which cannot be combined with it. Absent when the CLI offers no
  // such variable, in which case only the flag selects an environment.
  readonly environmentEnv?: string;
  readonly baseUrlEnv?: string;
  readonly auth?: CliAuthDefinition;
  // Registers `upgrade`/`uninstall`. Absent when no channel publishes the npm package or a
  // standalone executable, so a CLI with nothing to upgrade to registers neither. The daily update
  // check is deliberately not here: it belongs to running the CLI, not to building its program
  // (see `checkForUpdates`).
  readonly addUpgradeCommands?: (program: Command, binaryName: string, version: string) => void;
};

type OutputOptions = {
  readonly format: OutputFormat;
  // Command path shown above each `pretty` card or table (e.g. `workers list`).
  readonly title?: string;
  readonly transform?: string;
  readonly rawOutput?: boolean;
  readonly maxItems?: number;
  readonly failOnWebSocketError?: boolean;
  readonly onLimit?: () => void;
};

type GlobalOptions = {
  readonly baseUrl?: string;
  readonly environment?: string;
  readonly timeout?: string;
  readonly maxRetries?: string;
  readonly format?: OutputFormat;
  readonly formatError?: OutputFormat;
  readonly transform?: string;
  readonly transformError?: string;
  readonly rawOutput?: boolean;
  readonly debug?: boolean;
  readonly stdin?: boolean;
  readonly noStdinFiles?: boolean;
  readonly noInput?: boolean;
  readonly maxItems?: string;
};

export const createProgram = ({
  SDK,
  binaryName,
  version,
  description,
  defaultFormat,
  defaultErrorFormat,
  clientOptions,
  commands,
  agentGuide,
  groups,
  completions,
  manPages = [],
  environments = [],
  defaultEnvironment,
  environmentEnv,
  baseUrlEnv,
  auth,
  addUpgradeCommands,
}: CreateProgramOptions): Command => {
  const selection: EnvironmentSelection = { environments, defaultEnvironment, environmentEnv, baseUrlEnv };
  const program = helpOnBareInvocation(usageExitCode(new Command()));
  // `-v`/`--version` prints `<binary> version <x>`, the line other command-line tools print, so a
  // script that reads the version from it keeps working. Only the printed line changes:
  // `program.version()` still returns the bare version, which `context` reports and release tooling
  // rewrites. Commander prints that bare string from its own `option:version` listener, so this one
  // is registered before `.version()` below adds Commander's: listeners run in registration order,
  // and this one ends the run before Commander's can print. It writes and exits through the same
  // hooks Commander's does (`configureOutput` and the exit override), so an embedder of `getProgram`
  // that captures output or overrides the exit sees `--version` exactly as before.
  program.on('option:version', () => {
    const line = binaryName + ' version ' + version + '\n';
    program.configureOutput().writeOut?.(line);
    const commander = program as unknown as CommandExit;
    commander._exit(0, 'commander.version', version);
  });
  program
    .enablePositionalOptions()
    .name(binaryName)
    .description(description)
    .version(version, '-v, --version')
    .showHelpAfterError()
    .option('--base-url <url>', 'Override the base URL for API requests')
    .option('--timeout <ms>', 'Request timeout in milliseconds')
    .option('--max-retries <count>', 'Number of retries for retryable failures')
    .option(
      '--format <format>',
      'Output format: auto, json, jsonl, pretty, raw, toon, yaml',
      (value: string) => formatOption(program, '--format', value),
      defaultFormat,
    )
    .option(
      '--format-error <format>',
      'Error output format: auto, json, jsonl, pretty, raw, toon, yaml',
      (value: string) => formatOption(program, '--format-error', value),
      defaultErrorFormat,
    )
    .option('--transform <path>', 'GJSON path to transform data output')
    .option('--transform-error <path>', 'GJSON path to transform error output')
    .option('-r, --raw-output', 'Print transformed string values without JSON quotes')
    .option('--debug', 'Enable SDK debug logging')
    .option('--stdin', 'Read JSON/YAML from stdin through EOF, waiting for delayed input')
    .addOption(noStdinFilesOption())
    .addOption(noInputOption());

  program.hook('preAction', (_program, actionCommand) => {
    const { transform, transformError } = transformPaths(actionCommand);
    for (const [flag, path] of [
      ['--transform', transform],
      ['--transform-error', transformError],
    ] as const) {
      const problem = path === undefined ? undefined : transformPathProblem(path);
      if (problem !== undefined) actionCommand.error('error: ' + flag + ': ' + problem, { exitCode: 2 });
    }
  });
  program.hook('preAction', (_program, actionCommand) => {
    setNoInput(actionCommand.optsWithGlobals<GlobalOptions>().noInput === true);
  });

  // Registered only for an API that declares more than one environment, because that is when the
  // embedded SDK accepts an `environment` option at all. No Commander default is set: the SDK
  // applies its own default, and a value here would look explicitly passed and trip the
  // mutual-exclusion check below against a `--base-url` the user did pass on purpose.
  if (environments.length > 0) {
    program.option('--environment <name>', environmentFlagDescription(selection));
  }

  // Register configured client options (auth credentials, org headers, etc.) as global flags.
  // Mirrored on each subcommand below so users can supply them either before or after the verb.
  for (const option of clientOptions) {
    program.option('--' + option.name + ' <value>', clientOptionDescription(option));
  }

  for (const definition of commands)
    addGeneratedCommand(program, SDK, clientOptions, definition, groups, selection, auth);

  if (environments.length > 0) addEnvironmentsCommand(program, selection, defaultFormat);

  if (completions) addCompletionCommand(program, binaryName, completions);
  addHiddenCompatibilityCommands(program, binaryName, manPages);
  if (auth) addAuthCommands(program, auth, selection);
  if (addUpgradeCommands) addUpgradeCommands(program, binaryName, version);

  // Everything registered above that `addGeneratedCommand` did not mark is the runtime's own
  // (`completion`, `login`, `upgrade`, …), and `context` describes it that way. Registered last, so
  // the hidden `context` command never shadows a name the commands above claimed.
  markUnmarkedCommands(program, 'builtin');
  addContextCommand(program, usageExitCode, agentGuide);
  acceptNoInput(program);

  return program;
};

// A boolean flag is a Commander switch that takes no separate value: `--include-drafts` alone
// means true. Registering it with an optional value instead (`--include-drafts [value]`) would
// let Commander take the next word as that value, so `--include-drafts some-positional` would
// swallow the positional. The value therefore rides only after `=` (`--include-drafts=false`,
// read as `strconv.ParseBool` reads it, or `null` on a nullable flag), and `--no-include-drafts`
// is the same `false`. Commander refuses both spellings as unknown options for a switch, so each is
// rewritten to the bare switch before Commander parses the line, and the value it stood for is set
// after.
//
// Only a word Commander would read as an option is rewritten: the scan skips the value a
// value-taking option consumes, as Commander does, so `--query --include-drafts=false` still
// sends that text as the query, and nothing after `--` is touched.
//
// Commander sees every spelling as the bare switch, so its `option:<name>` event carries no
// value. The value each occurrence was typed with is queued in `typedSwitchValues`, in
// command-line order, for the array-of-objects item log, which replays every occurrence rather
// than the last value.
const typedSwitchValues = new WeakMap<Command, Map<string, (boolean | null)[]>>();

const acceptBooleanValues = (command: Command, flags: readonly CliFlagDefinition[]): void => {
  // Long spelling of each generated boolean flag, and whether its schema admits null.
  const names = new Map(
    flags.flatMap((flag) =>
      flag.valueKind === 'boolean' ? [['--' + flag.name, flag.nullable === true] as const] : [],
    ),
  );
  if (names.size === 0) return;
  type CommandOption = Command['options'][number];
  const parseOptions = command.parseOptions.bind(command);
  const isOptionWord = (arg: string | undefined): boolean =>
    arg !== undefined && arg.length > 1 && arg.startsWith('-');
  // A generated boolean flag still registered as a plain switch: a custom command may have replaced it.
  const switchFor = (long: string): CommandOption | undefined => {
    if (!names.has(long)) return undefined;
    const option = command.options.find((candidate) => candidate.long === long);
    return option && !option.required && !option.optional && !option.negate ? option : undefined;
  };
  command.parseOptions = (args: string[]) => {
    const rewritten = [...args];
    const values = new Map<CommandOption, boolean | null>();
    const typed = new Map<string, (boolean | null)[]>();
    typedSwitchValues.set(command, typed);
    // Sets the value Commander will be given after it parses, and queues it for the item log.
    const record = (option: CommandOption, value: boolean | null): void => {
      values.set(option, value);
      if (option.long) typed.set(option.long, [...(typed.get(option.long) ?? []), value]);
    };
    let variadic = false;
    for (let index = 0; index < rewritten.length; index += 1) {
      const arg = rewritten[index] as string;
      if (arg === '--') break;
      if (variadic && !isOptionWord(arg)) continue;
      variadic = false;
      const known = command.options.find((option) => option.long === arg || option.short === arg);
      if (known) {
        const own = switchFor(arg);
        if (own) record(own, true);
        else if (known.required || (known.optional && !isOptionWord(rewritten[index + 1]))) index += 1;
        variadic = known.variadic;
        continue;
      }
      const equals = arg.indexOf('=');
      const negated = arg.startsWith('--no-') ? switchFor('--' + arg.slice('--no-'.length)) : undefined;
      const valued = arg.startsWith('--') && equals > 2 ? switchFor(arg.slice(0, equals)) : undefined;
      const option = negated ?? valued;
      if (!option?.long) continue;
      const text = arg.slice(equals + 1);
      try {
        record(
          option,
          negated
            ? false
            : names.get(option.long) && text === 'null'
              ? null
              : booleanValue(text, option.long, text),
        );
      } catch (error) {
        command.error('error: ' + (error instanceof Error ? error.message : String(error)), { exitCode: 2 });
      }
      rewritten[index] = option.long;
    }
    const parsed = parseOptions(rewritten);
    for (const [option, value] of values)
      command.setOptionValueWithSource(option.attributeName(), value, 'cli');
    return parsed;
  };
};

// Commander's exit routine: the exit override when one is set, `process.exit` otherwise. It is
// private, and declared here only so the version listener above can end the run the way
// Commander's own listener does.
type CommandExit = { _exit(exitCode: number, code: string, message: string): never };

// Routes Commander's own exits through the documented status.
//
// Commander defaults every parse failure — unknown flag, missing option-argument, unknown
// command — to exit 1, which is the status reserved here for an unclassified API failure, so a
// caller branching on the status could not tell a typo from a request that actually ran and
// failed. Only a zero exit (--help, --version) is passed through unchanged; everything else
// Commander exits on is a usage error by definition.
//
// This has to be applied to every command object: `addCommand` does not copy the callback the
// way `.command()` does, so setting it on the program alone would leave the subcommands — where
// flags are actually parsed — still exiting 1.
//
// Commander's report is written through `usageErrorText` for the same reason: every command
// passes through here, so `--format-error pretty` renders a usage error the way it renders a
// failed request. Every other format hands the report to the `outputError` the command already
// had — Commander's own, or one that extension code set through `cli.program` — so that keeps working.
const usageExitCode = (command: Command): Command => {
  const current = command.configureOutput().outputError;
  // A command can come through here twice (extension code's tree walk repeats the runtime's own), and
  // a `.command()` child shares its parent's output settings, so the handler found may be one of
  // ours; the one it wraps is used instead, or every report would be rewritten twice.
  const wrapped =
    current && WRAPPED_OUTPUT_ERRORS.has(current) ? WRAPPED_OUTPUT_ERRORS.get(current) : current;
  /** Writes the report as `pretty` error text under that format, and through the wrapped handler otherwise. */
  const outputError = (text: string, write: (text: string) => void): void => {
    if (errorFormatOf(command) === 'pretty') write(usageErrorText(text));
    else if (wrapped) wrapped(text, write);
    else write(text);
  };
  WRAPPED_OUTPUT_ERRORS.set(outputError, wrapped);
  return command
    .exitOverride((error) => process.exit(error.exitCode === 0 ? 0 : 2))
    .configureOutput({ outputError });
};

/** A Commander `outputError` handler. */
type OutputErrorHandler = (text: string, write: (text: string) => void) => void;

/** Each `outputError` `usageExitCode` installed, mapped to the handler it delegates to. */
const WRAPPED_OUTPUT_ERRORS = new WeakMap<OutputErrorHandler, OutputErrorHandler | undefined>();

/**
 * The `--format-error` a command was invoked with, merged over the program's as a request reads it.
 * A usage error can be raised before the flag itself was parsed, and then reads the default.
 */
const errorFormatOf = (command: Command): OutputFormat =>
  normalizeFormat(
    command.opts<GlobalOptions>().formatError ?? command.optsWithGlobals<GlobalOptions>().formatError,
    'auto',
  );

/**
 * Commander's usage report, rewritten as the `pretty` error text.
 *
 * Commander prefixes every report with `error: ` and puts a suggestion for a mistyped command or
 * flag on a line of its own in parentheses; that line is the hint.
 */
const usageErrorText = (text: string): string => {
  const report = text.replace(/\n+$/u, '');
  const suggestion = /\n\((Did you mean [^\n]*)\)$/u.exec(report);
  const message = (suggestion ? report.slice(0, suggestion.index) : report).replace(/^error: /u, '');
  return prettyErrorText({ message, ...(suggestion ? { hint: suggestion[1] } : {}) });
};

/**
 * Writes a failure the runtime reports as a bare message, outside Commander and `writeError` (an
 * unsupported shell, a failed sign-in, a man-page copy that cannot run): the `pretty` error text
 * under that format, the plain message under every other.
 */
const writeErrorMessage = (command: Command, message: string): void => {
  process.stderr.write(errorFormatOf(command) === 'pretty' ? prettyErrorText({ message }) : message + '\n');
};

// Prints the completion script for one shell. The scripts are generated from the same command
// table this program is built from, so they always describe the commands and flags below; nothing
// is derived from the live Commander tree, and no shell code is assembled at runtime.
//
// `@completion` is the same command under the name other generated CLIs give it, so a shell setup
// or packaging script written for one of them keeps working. It is registered as a second, hidden
// command sharing the action rather than through `.alias()`, because an alias is listed in `--help`
// and this name is only there for scripts that already use it.
const addCompletionCommand = (
  program: Command,
  binaryName: string,
  completions: Readonly<Record<string, string>>,
): void => {
  const shells = Object.keys(completions);
  const action = (requested: string): void => {
    // `powershell` is the name some setups use for the shell `pwsh` names; it gets the same script.
    const shell =
      requested === 'powershell' && Object.prototype.hasOwnProperty.call(completions, 'pwsh')
        ? 'pwsh'
        : requested;
    // Own-property lookup only: a bare `completions[shell]` would resolve inherited keys like
    // "constructor" or "__proto__" to something that is not a completion script.
    const script = Object.prototype.hasOwnProperty.call(completions, shell) ? completions[shell] : undefined;
    if (script === undefined) {
      writeErrorMessage(
        program,
        "Unsupported shell '" + requested + "'. Supported shells: " + shells.join(', '),
      );
      process.exitCode = 2;
      return;
    }
    processStdout.write(script);
  };
  program
    .command('completion')
    .description('Print a shell completion script (' + shells.join(', ') + ')')
    .argument('<shell>', 'Shell to print a completion script for: ' + shells.join(', '))
    .addHelpText('after', completionHelpExamples(binaryName, shells))
    .action(action);
  program
    .command('@completion', { hidden: true })
    .description('Print a shell completion script (' + shells.join(', ') + ')')
    .argument('<shell>', 'Shell to print a completion script for: ' + shells.join(', '))
    .action(action);
};

// Hidden commands kept for scripts written against the names other generated CLIs use. Neither is
// in `--help`, the completion scripts, the man pages or the README beyond a line, since nobody should
// reach for them in new setups.
//
// `__complete` is what a completion script saved from such a CLI calls on every Tab press, to ask
// the binary for candidates. This CLI's scripts are static and never call it, so it answers with
// nothing and exits 0: a stale script then completes nothing, instead of printing "unknown command"
// into the middle of the line being typed. It accepts any words and options for the same reason.
//
// `@manpages` writes the man pages this package ships into `<dir>/man1/`, for packaging scripts
// that build a release by running it.
const addHiddenCompatibilityCommands = (
  program: Command,
  binaryName: string,
  manPages: readonly string[],
): void => {
  program
    .command('__complete', { hidden: true })
    .description("Answers completion requests from other CLIs' scripts with nothing")
    .argument('[words...]')
    .allowUnknownOption()
    .allowExcessArguments()
    .helpOption(false)
    .action(() => undefined);
  program
    .command('@manpages', { hidden: true })
    .description('Write the man pages to <dir>/man1')
    .option('-o, --output <dir>', 'Directory to write man1/ into', 'man')
    .option('-z, --gzip', 'Write gzip-compressed pages (.1.gz), the default')
    .option('--no-gzip', 'Do not write gzip-compressed pages')
    .option('--text', 'Also write uncompressed pages (.1)')
    .action((options: { output: string; gzip?: boolean; text?: boolean }, command: Command) =>
      writeManPages(binaryName, manPages, options, command),
    );
};

// How a built-in command that makes no request reports a failure of its own (the man pages' "The
// command failed" for `local` commands). Named so the bare `1`, which otherwise means an
// unclassified API failure, is never set as a literal in this runtime.
const LOCAL_FAILURE_EXIT_CODE = 1;

// A man page file name from the generated table: a bare `.1` file name, never a path.
const MAN_PAGE_NAME = /^[A-Za-z0-9_][A-Za-z0-9._-]*\.1$/;

// Copies the shipped man pages into `<output>/man1/`, gzipped (`.1.gz`) unless `--no-gzip`, and
// also as plain `.1` with `--text`. The output directory is whatever the user named, created as
// needed; the file names come only from the generated table and are checked again here, so nothing
// is written outside `man1/`. Existing pages there are overwritten, through a symlink if one is
// at a page's name: the directory is the user's own choice, as with any output path.
const writeManPages = (
  binaryName: string,
  pages: readonly string[],
  options: { output: string; gzip?: boolean; text?: boolean },
  command: Command,
): void => {
  // With gzip off and no `--text` there is nothing to write, and a packaging script would ship an
  // empty `man1/` under a success message; it is refused as the usage error it is instead.
  if (options.gzip === false && !options.text) {
    writeErrorMessage(command, '--no-gzip writes nothing without --text.');
    process.exitCode = 2;
    return;
  }
  const source = manPageDirectory(binaryName);
  if (source === undefined) {
    writeErrorMessage(
      command,
      'The man pages for this build of ' +
        binaryName +
        " could not be found. They ship in the npm package's man/ directory and beside the executable in each macOS and Linux release archive; the Windows archive carries none.",
    );
    process.exitCode = LOCAL_FAILURE_EXIT_CODE;
    return;
  }
  const target = join(options.output, 'man1');
  try {
    // Every page is read before anything is written, so a missing one leaves no half-written set.
    const contents = pages
      .filter((page) => MAN_PAGE_NAME.test(page))
      .map((page) => [page, readFileSync(join(source, page))] as const);
    mkdirSync(target, { recursive: true });
    for (const [page, text] of contents) {
      if (options.gzip !== false) writeFileSync(join(target, page + '.gz'), gzipSync(text));
      if (options.text) writeFileSync(join(target, page), text);
    }
  } catch (error) {
    writeErrorMessage(
      command,
      'Could not write the man pages to ' +
        target +
        ': ' +
        (error instanceof Error ? error.message : String(error)),
    );
    process.exitCode = LOCAL_FAILURE_EXIT_CODE;
    return;
  }
  processStdout.write('Wrote manpages to ' + options.output + '\n');
};

// The directory holding the shipped pages, or undefined when none is found.
//
// The pages are read from disk rather than embedded in the runtime: every channel already ships
// them as files (the npm package's `man/`, and `man/` beside the executable in each release
// archive, which Homebrew and the install script move into `share/man/man1`), and embedding them
// would carry a second copy of every page in each build. So the package's own `man/` is tried first,
// two directories above this module in `src/cli` or three in `dist/esm/cli`; then, for a compiled
// executable (whose modules live in a virtual file system), `man/` beside it and the
// `share/man/man1` its install put them in (`install.sh` pairs `…/bin` with `…/share/man/man1`, and
// `/bin` with `/usr/share/man/man1`). A directory counts only when it holds the overview page.
const manPageDirectory = (binaryName: string): string | undefined => {
  const candidates: string[] = [];
  // A compiled build serves its modules from a virtual file system (`/$bunfs/` on Unix, `~BUN` on
  // Windows), where these would resolve to an unrelated `/man`; only a real module path is used.
  const here = import.meta.url.startsWith('file:') ? dirname(fileURLToPath(import.meta.url)) : undefined;
  if (here !== undefined && !/^(?:\/\$bunfs\/|[A-Za-z]:[\\/]~BUN[\\/])/.test(here)) {
    candidates.push(join(here, '..', '..', 'man'), join(here, '..', '..', '..', 'man'));
  }
  try {
    const executable = realpathSync(process.execPath);
    // Only a compiled build is named after the binary; under Node or Bun the executable is the
    // interpreter, whose neighbours are not this package's.
    if (basename(executable).replace(/\.exe$/i, '') === binaryName) {
      candidates.push(join(dirname(executable), 'man'));
      // The install directory as `install.sh` saw it may not be the resolved one (a `~/.local/bin`
      // that is itself a symlink), so every absolute PATH entry whose command resolves to this
      // executable is paired with its man directory too, by the rule `install.sh` uses.
      const linked = (process.env.PATH ?? '').split(pathDelimiter).filter((entry) => {
        try {
          return isAbsolute(entry) && realpathSync(join(entry, basename(process.execPath))) === executable;
        } catch {
          return false;
        }
      });
      for (const bin of [dirname(executable), ...linked]) {
        const trimmed = bin.replace(/\/+$/, '') || '/';
        if (trimmed === '/bin') candidates.push('/usr/share/man/man1');
        else if (basename(trimmed) === 'bin') candidates.push(join(dirname(trimmed), 'share', 'man', 'man1'));
      }
    }
  } catch {
    // An executable path that cannot be resolved leaves only the package candidates.
  }
  return candidates.find((candidate) => {
    try {
      return statSync(join(candidate, binaryName + '.1')).isFile();
    } catch {
      return false;
    }
  });
};

// Shows how to load each script, since every shell wires completions up differently.
const completionHelpExamples = (binaryName: string, shells: readonly string[]): string => {
  const examples: Record<string, string> = {
    bash: '  eval "$(' + binaryName + ' completion bash)"  # or write it to /etc/bash_completion.d',
    zsh: '  eval "$(' + binaryName + ' completion zsh)"  # or write it to a directory on $fpath',
    fish: '  ' + binaryName + ' completion fish | source  # or write it to ~/.config/fish/completions',
    pwsh: '  ' + binaryName + ' completion pwsh | Out-String | Invoke-Expression  # add to $PROFILE',
  };
  const lines = shells.map((shell) => examples[shell]).filter((line): line is string => line !== undefined);
  return lines.length > 0 ? '\nAdd one of these to your shell startup file:\n' + lines.join('\n') : '';
};

// Help text for `--environment`, naming the environments the embedded SDK accepts and the one it
// falls back to.
//
// Kept in step with `environmentFlagDescription` in the generator's `helpers/environments.ts`, which
// renders the same sentence into the man pages, the README, and the completion scripts. It is built
// here rather than passed in because this runtime is one fixed file for every generated CLI: only
// the data handed to `createProgram` varies.
const environmentFlagDescription = ({
  environments,
  defaultEnvironment,
  environmentEnv,
}: EnvironmentSelection): string => {
  const names = environments.map((environment) => environmentLabel(environment.name)).join(', ');
  return (
    'Named environment to target: ' +
    names +
    (environmentEnv ? ' (can also be set with ' + environmentEnv + ' env var)' : '') +
    (defaultEnvironment ? ' (default: ' + environmentLabel(defaultEnvironment) + ')' : '')
  );
};

// Reduces a configured environment name to text that is safe on one line of the help column.
//
// Commander wraps a flag description into a column, so a newline in a name would tear the option
// list apart, and a control character would be written to the terminal as an escape sequence when
// help is printed. Only the description is reduced: `--environment` still matches against the name
// itself, and the `environments` command prints it unchanged.
// biome-ignore lint/suspicious/noControlCharactersInRegex: dropping control characters is the point.
// Whitespace collapses first, so a line break becomes the space it reads as; dropping control
// characters first would swallow it and run the words either side of it together.
const environmentLabel = (name: string): string =>
  name
    .replace(/\s+/gu, ' ')
    .replace(/[\u0000-\u001F\u007F-\u009F]/gu, '')
    .trim();

// Lists the configured environments, so what `--environment` accepts is discoverable from the CLI
// itself rather than only from its docs.
//
// It prints through the same writer every generated command uses and takes its own `--format`, so a
// script can read the URLs straight out of it (`--format json`) instead of parsing the table a human
// reads. The URLs are printed masked, as every URL the CLI prints is: a userinfo up to its last
// `@` and a credential query value read `***`.
//
// "Default" is the environment a command without `--environment` uses, so an exported
// environment variable naming a configured one moves the mark there: every such command now goes
// to it. An unknown name leaves the configured default marked, since every other command refuses
// that value and this list is where a user looks up what it should have been.
const addEnvironmentsCommand = (
  program: Command,
  { environments, defaultEnvironment, environmentEnv }: EnvironmentSelection,
  defaultFormat: OutputFormat,
): void => {
  // Read when the command runs, not when it is registered, like every other environment variable.
  const listRows = (): { readonly name: string; readonly url: string; readonly default: boolean }[] => {
    const ambient = ambientEnvironment(environmentEnv);
    const effective = environments.some((environment) => environment.name === ambient)
      ? ambient
      : defaultEnvironment;
    return environments.map((environment) => ({
      name: environment.name,
      // Printed, in every format: a configured URL is masked like any other URL the CLI prints. The
      // URL requests go to is read from the table itself, never from this row.
      url: redactUrl(environment.url),
      default: environment.name === effective,
    }));
  };
  const listing: Command = program
    .command('environments')
    .description('List the named environments --environment can select')
    .option(
      '--format <format>',
      'Output format: auto, json, jsonl, pretty, raw, toon, yaml',
      (value: string) => formatOption(listing, '--format', value),
    )
    .action(async (options: { readonly format?: string }) => {
      // A machine format asked for by name is answered with the rows; anything else is a person
      // reading, so the list is drawn the way the sign-in picker draws its own. `auto` lands here
      // rather than on JSON because this command exists to be read, not parsed — a script names
      // the format it wants, and `--format json` is what the README and the man page tell it to.
      const rows = listRows();
      const requested = options.format ?? program.opts<GlobalOptions>().format;
      if (requested === undefined || requested === 'auto' || requested === 'pretty') {
        writeEnvironmentList(rows);
        return;
      }
      await writeOutput(rows, { format: normalizeFormat(requested, defaultFormat), title: 'environments' });
    });
};

// Draws the environments as the list a person reads: the default marked and coloured, each URL
// dimmed behind its name, through the same renderer the sign-in picker uses for its rows.
//
// Escapes only when stdout is a terminal, so a redirected list is the same text without them —
// and the names are printed as configured, since this is the one place they are the value to type
// rather than prose about it.
const writeEnvironmentList = (
  rows: readonly { readonly name: string; readonly url: string; readonly default: boolean }[],
): void => {
  const columns = Number(processStdout.columns) || 80;
  const color = Boolean(processStdout.isTTY);
  const width = Math.max(0, ...rows.map((row) => row.name.length));
  for (const row of rows) {
    const label = row.name.padEnd(width, ' ');
    const detail = row.url + (row.default ? '  (default)' : '');
    processStdout.write(listRow(label, detail, { columns, selected: row.default, color }) + '\n');
  }
};

// The environment the selecting variable names, or undefined when it is unset or not offered.
// Blank is unset, as the embedded SDK treats its own variables: an `export NAME=` left in a shell
// profile must not select an environment called "". Shared by `resolveEnvironment` and the
// `environments` list, so the two cannot disagree about which environment the variable picks.
const ambientEnvironment = (environmentEnv: string | undefined): string | undefined =>
  environmentEnv ? process.env[environmentEnv]?.trim() || undefined : undefined;

// Resolves the environment a command targets: `--environment`, else the environment variable that
// stands in for it, checked against the configured list.
//
// Every failure is a usage error: no request is built for any of them, and none is one the embedded
// SDK can report in command-line terms. An unknown name reaches the client as a key it cannot index,
// leaving it with no base URL at all, and a URL paired with an environment is rejected there with a
// message naming `baseURL: null` — a library construct a command line has no spelling for, which is
// the same reason `buildClient` restates the credential guard.
//
// `login` and `logout` resolve through here too, because the environment decides which stored
// credential a request carries: the two must agree on it or a sign-in lands where no request looks.
const resolveEnvironment = (
  options: GlobalOptions,
  command: Command,
  { environments, environmentEnv, baseUrlEnv }: EnvironmentSelection,
): string | undefined => {
  // Answered before the option bag is read at all: with no environments configured the CLI never
  // registers `--environment`, so an `environment` key here belongs to something else — a client
  // option of that name, whose value would otherwise be rejected as an environment (and, for a
  // credential, echoed into the error).
  if (environments.length === 0) return undefined;
  const flagged = options.environment;
  // A URL typed on this command line outranks an environment exported for the whole shell, the
  // precedence every other option follows — so the variable is not even read, and a stale value in
  // it cannot fail a command that named its URL. Trimmed, as the request path trims it: a blank
  // `--base-url` is no flag at all, so it cannot outrank anything.
  if (flagged === undefined && options.baseUrl?.trim()) return undefined;
  const ambient = ambientEnvironment(environmentEnv);
  const selected = flagged ?? ambient;
  if (selected === undefined) return undefined;
  const names = environments.map((environment) => environment.name);
  if (!names.includes(selected)) {
    command.error(
      "error: unknown environment '" +
        environmentLabel(selected) +
        "'" +
        (flagged === undefined ? ' in ' + environmentEnv : '') +
        '. Available environments: ' +
        names.map(environmentLabel).join(', '),
      { exitCode: 2 },
    );
  }
  if (flagged !== undefined) {
    // Each names a base URL on its own, so honoring either would silently discard the other.
    // Trimmed like every other reading of the flag: a blank `--base-url` names no URL, so it
    // conflicts with nothing, and the variable form below already treats it that way.
    if (options.baseUrl?.trim()) {
      command.error(
        'error: --environment cannot be combined with --base-url, which already names the URL to call',
        { exitCode: 2 },
      );
    }
    return selected;
  }
  // Two exported variables, each naming where requests go, with nothing to say which was meant.
  // The embedded SDK refuses a base URL beside an environment for the same reason, so this is not
  // settled by picking one: a production URL exported last week must not quietly beat a staging
  // environment exported today, or the other way round.
  if (baseUrlEnv && process.env[baseUrlEnv]?.trim()) {
    command.error(
      'error: ' +
        environmentEnv +
        ' and ' +
        baseUrlEnv +
        ' are both set, and each names where requests go. Unset one, or pass --environment or --base-url to choose.',
      { exitCode: 2 },
    );
  }
  return selected;
};

// `login`/`logout` sit at the top level unless the API already claims one of those names, in
// which case they fall back under an `auth` parent. That parent is created here rather than
// from the command table, so it needs its own description or `--help` lists a bare `auth`,
// which is the very thing the group table exists to prevent. Both paths are described so
// whichever one creates the group first carries it.
const authGroups = (auth: CliAuthDefinition): readonly CliCommandGroup[] => [
  { commandPath: auth.loginPath.slice(0, -1), description: 'Sign in and out' },
  { commandPath: auth.logoutPath.slice(0, -1), description: 'Sign in and out' },
];

const addAuthCommands = (
  program: Command,
  auth: CliAuthDefinition,
  selection: EnvironmentSelection,
): void => {
  const flows = auth.methods.map((method) => method.name).join(', ');
  const login = usageExitCode(new Command(auth.loginPath.at(-1) ?? 'login'))
    .description('Sign in and save credentials for later commands')
    .showHelpAfterError()
    .option('--base-url <url>', 'Sign in against this base URL instead of the default')
    .option('--flow <name>', 'Sign-in flow to use: ' + flows)
    .addOption(noInputOption())
    .addHelpText('after', authFlowHelp(auth))
    .action(async (_options: unknown, command: Command) => {
      const options = command.optsWithGlobals<GlobalOptions & { flow?: string }>();
      const environment = resolveEnvironment(options, command, selection);
      await runAuthCommand(command, () =>
        runLogin(
          auth,
          credentialBaseUrl(auth, options.baseUrl, environment),
          options.flow,
          loginCommandFor(environment),
        ),
      );
    });
  addEnvironmentOption(login, selection);
  ensureCommandPath(program, auth.loginPath.slice(0, -1), authGroups(auth)).addCommand(login);

  const logout = usageExitCode(new Command(auth.logoutPath.at(-1) ?? 'logout'))
    .description('Forget saved credentials')
    .showHelpAfterError()
    .option('--base-url <url>', 'Forget the credentials saved for this base URL (not with --all)')
    .option('--all', 'Forget every saved credential, for every base URL')
    .action(async (_options: unknown, command: Command) => {
      const options = command.optsWithGlobals<GlobalOptions & { all?: boolean }>();
      if (options.all === true) {
        if (options.baseUrl?.trim()) {
          command.error(
            'error: --base-url cannot be combined with --all, which forgets the credentials of every base URL',
            { exitCode: 2 },
          );
        }
        if (selection.environments.length > 0 && options.environment !== undefined) {
          command.error(
            'error: --environment cannot be combined with --all, which forgets the credentials of every environment',
            { exitCode: 2 },
          );
        }
        await runAuthCommand(command, () => runLogout(auth, '', true));
        return;
      }
      const environment = resolveEnvironment(options, command, selection);
      await runAuthCommand(command, () =>
        runLogout(auth, credentialBaseUrl(auth, options.baseUrl, environment), false),
      );
    });
  addEnvironmentOption(logout, selection);
  ensureCommandPath(program, auth.logoutPath.slice(0, -1), authGroups(auth)).addCommand(logout);
};

// Lets `login` and `logout` take `--environment` after the verb, as every request command does.
const addEnvironmentOption = (command: Command, selection: EnvironmentSelection): void => {
  if (selection.environments.length > 0)
    command.option('--environment <name>', environmentFlagDescription(selection));
};

const runAuthCommand = async (command: Command, run: () => string | Promise<string>): Promise<void> => {
  try {
    processStdout.write((await run()) + '\n');
  } catch (error) {
    writeErrorMessage(command, error instanceof Error ? error.message : String(error));
    process.exitCode = error instanceof UsageError ? 2 : 10;
  } finally {
    for (const warning of takeWarnings()) process.stderr.write(warning + '\n');
  }
};

// The base URL a stored credential is filed under for this invocation. One resolver for `login`,
// `logout` and the request path, so a sign-in lands exactly where a later request looks.
const credentialBaseUrl = (
  auth: CliAuthDefinition,
  flag: string | undefined,
  environment: string | undefined,
): string =>
  flag?.trim() ||
  auth.environments?.find((entry) => entry.name === environment)?.url ||
  process.env[auth.baseUrlEnv]?.trim() ||
  auth.defaultBaseUrl;

// Lists the flows by name so `--flow` can be used without first running the picker.
const authFlowHelp = (auth: CliAuthDefinition): string =>
  '\nSign-in flows:\n' + auth.methods.map((method) => '  ' + method.name + '  ' + method.label).join('\n');

/**
 * `--no-stdin-files` as a plain switch read as `noStdinFiles`, not as Commander's negation of a
 * `--stdin-files` option: a spec param named `stdin-files` would otherwise get `false` written into it.
 */
const noStdinFilesOption = (): Option => {
  const option = new Option(
    '--no-stdin-files',
    'Send @ values in piped JSON/YAML as text instead of reading files',
  );
  option.negate = false;
  return option;
};

// `--no-input` as a plain switch read as `noInput`, not as Commander's negation of `--input`: a
// spec param named `input` registers `--input <value>`, and a negation would write `false` into it.
const noInputOption = (): Option => {
  const option = new Option('--no-input', 'Never prompt; a command that would ask fails instead');
  option.negate = false;
  return option;
};

// `--no-input` turns prompting off for the whole run, so every command takes it: with positional
// options a flag after a subcommand is parsed by that subcommand alone, and a script appending it
// to any command line must not meet "unknown option". Generated commands and groups register it
// themselves; this gives it to the runtime's own leaves (`completion`, `logout`, `upgrade`, `context`,
// …). Every group here came from `ensureCommandPath`, which registered it with positional options.
// Extension code runs later: its chain commands and groups get the flag as they are built, and a
// command it adds straight on Commander keeps only the flags it declares.
const acceptNoInput = (command: Command): void => {
  const declared = command.options.some((option) => option.long === '--no-input');
  if (command.commands.length === 0 && !declared) command.addOption(noInputOption());
  for (const child of command.commands) acceptNoInput(child);
};

const clientOptionDescription = (option: CliClientOptionDefinition): string => {
  const parts: string[] = [];
  if (option.description) parts.push(option.description);
  if (option.env) parts.push('(can also be set with ' + option.env + ' env var)');
  // Stated last, matching resolution order: the flag wins, then the env var, then this value.
  if (option.defaultValue !== undefined) parts.push('(defaults to ' + option.defaultValue + ')');
  return parts.join(' ');
};

// Constructs the embedded client, restating its credential guard in command-line terms.
//
// The SDK's own guard is worded for a library caller — "instantiate the X client with an apiKey
// option, like new X({ apiKey: ... })" — which names something a CLI user cannot do. That wording
// is fixed upstream to match the reference SDKs byte for byte, so it is restated here rather than
// changed there. The environment variable is the anchor for the match: it is the one token of the
// message this runtime also knows, so an unrelated constructor failure is rethrown untouched
// instead of being reported as a missing credential.
const buildClient = (
  SDK: CreateProgramOptions['SDK'],
  options: Record<string, unknown>,
  clientOptions: readonly CliClientOptionDefinition[],
  environment: string | undefined,
): Record<string, unknown> => {
  try {
    return new SDK(options) as Record<string, unknown>;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const missing = clientOptions.find((option) => option.env !== undefined && message.includes(option.env));
    if (!missing) throw error;
    throw new Error(
      'Missing credential: run `' +
        loginCommandFor(environment) +
        '`, pass --' +
        missing.name +
        ' <value>' +
        (missing.env ? ' or set the ' + missing.env + ' environment variable' : '') +
        '.',
    );
  }
};

const addGeneratedCommand = (
  program: Command,
  SDK: CreateProgramOptions['SDK'],
  clientOptions: readonly CliClientOptionDefinition[],
  definition: CliCommandDefinition,
  groups: readonly CliCommandGroup[] | undefined,
  selection: EnvironmentSelection,
  auth: CliAuthDefinition | undefined,
): void => {
  const parent = ensureCommandPath(program, definition.commandPath.slice(0, -1), groups);
  const commandName = definition.commandPath.at(-1) ?? definition.methodName;
  const command: Command = usageExitCode(new Command(commandName))
    .description(definition.summary ?? definition.description ?? '')
    .showHelpAfterError()
    .option('--base-url <url>', 'Override the base URL for API requests')
    .option('--timeout <ms>', 'Request timeout in milliseconds')
    .option('--max-retries <count>', 'Number of retries for retryable failures')
    .option(
      '--format <format>',
      'Output format: auto, json, jsonl, pretty, raw, toon, yaml',
      (value: string) => formatOption(command, '--format', value),
    )
    .option(
      '--format-error <format>',
      'Error output format: auto, json, jsonl, pretty, raw, toon, yaml',
      (value: string) => formatOption(command, '--format-error', value),
    )
    .option('--transform <path>', 'GJSON path to transform data output')
    .option('--transform-error <path>', 'GJSON path to transform error output')
    .option('-r, --raw-output', 'Print transformed string values without JSON quotes')
    .option('--debug', 'Enable SDK debug logging')
    .option('--stdin', 'Read JSON/YAML from stdin through EOF, waiting for delayed input')
    .addOption(noStdinFilesOption())
    .addOption(noInputOption());

  // Mirrored on the subcommand for the same reason the client options below are: so it can be
  // passed before or after the verb. Registered only when the API declares more than one
  // environment, matching the program-level registration.
  if (selection.environments.length > 0) {
    command.option('--environment <name>', environmentFlagDescription(selection));
  }

  // Mirror configured client-option flags on the subcommand so they can appear before or after the verb.
  for (const option of clientOptions) {
    command.option('--' + option.name + ' <value>', clientOptionDescription(option));
  }

  if (definition.iterable)
    command.option('--max-items <count>', 'Maximum number of streamed items to print; use -1 for unlimited');

  // Positionals are registered as optional Commander arguments because each one is also
  // accepted as an equivalent flag (e.g. `workers retrieve wkr_1` or `workers retrieve --id
  // wkr_1`); requiredness is enforced at call time once both spellings have been merged.
  for (const positional of definition.positional) {
    command.argument('[' + positional.name + ']', positional.description ?? '');
  }

  for (const flag of definition.flags) {
    const description = [
      flag.description,
      flag.required ? 'Required.' : undefined,
      flag.repeatable && flag.itemKind === 'object'
        ? 'Pass a JSON object per occurrence or a whole JSON array; arrays and items concatenate in order. Use @path to read a file, or pipe JSON on stdin.'
        : undefined,
      flag.arrayItemParent
        ? 'Its dotted flags set one field of the last item, or start a new item when that item already has the field; whole items and dotted flags apply in command-line order.'
        : undefined,
    ]
      .filter(Boolean)
      .join(' ');
    // A file flag takes a filesystem path, so it says so: the placeholder is the only hint in
    // `--help` that the value is opened rather than sent verbatim.
    const isPath = flag.valueKind === 'file' || flag.itemKind === 'file';
    const value = flag.valueKind === 'boolean' ? '' : isPath ? ' <path>' : ' <value>';
    if (flag.name === 'send') {
      command.option(
        '--' + flag.name + value,
        description,
        (value: string, previous: string[] | undefined) => [...(previous ?? []), value],
      );
      continue;
    }
    // Array params are repeatable single-value switches (`--status a --status b`); the custom
    // option-argument accumulates each occurrence so Commander does not overwrite the prior value.
    if (flag.repeatable) {
      command.option(
        '--' + flag.name + value,
        description,
        (value: string, previous: string[] | undefined) => [...(previous ?? []), value],
      );
      continue;
    }
    command.option('--' + flag.name + value, description);
  }

  // Commander keeps one value per option, so the order an array-of-objects flag and its dotted
  // item flags were typed in is lost by the time the action runs. Each occurrence is recorded
  // here as Commander parses it (`option:<name>` fires once per occurrence, in argv order, with
  // the raw value), and `objectArrayValue` replays them.
  const occurrences: FlagOccurrence[] = [];
  itemFlagOccurrences.set(command, occurrences);
  for (const flag of definition.flags) {
    if (!flag.arrayItem && !flag.arrayItemParent) continue;
    command.on('option:' + flag.name, (value: string | undefined) => {
      // A boolean switch fires with no value; the one it was typed with is queued by `acceptBooleanValues`.
      const queued =
        value === undefined
          ? typedSwitchValues
              .get(command)
              ?.get('--' + flag.name)
              ?.shift()
          : undefined;
      occurrences.push({ optionKey: flag.optionKey, value: queued === undefined ? value : queued });
    });
  }

  // Flag spelling for path params (`--id wkr_1`). `flagName` is absent when the name is already
  // taken — by a global flag, a client option, a generated flag, or Commander's own `--help`, which
  // lives in `_helpOption` where no scan of `command.options` could see it — and the param is then
  // accepted positionally only. The decision is made once, by the emitter, so the man pages and the
  // completion scripts advertise exactly the spellings registered here.
  for (const positional of definition.positional) {
    if (!positional.flagName) continue;
    command.option('--' + positional.flagName + ' <value>', positional.description ?? '');
  }

  acceptBooleanValues(command, definition.flags);

  command.action(async (...args: unknown[]) => {
    const command = args.at(-1);
    if (!(command instanceof Command)) throw new Error('Expected Commander command context');
    const positionalValues = args.slice(0, -1);
    await runGeneratedCommand(SDK, clientOptions, definition, command, positionalValues, selection, auth);
  });

  parent.addCommand(command);
  // Recorded for `context`: the command and every group on its path come from the API description.
  markCommand(command, { source: 'generated' });
  for (let group: Command | null = parent; group?.parent; group = group.parent)
    markCommand(group, { source: 'generated' });
};

const ensureCommandPath = (
  program: Command,
  path: readonly string[],
  groups: readonly CliCommandGroup[] | undefined,
): Command => {
  let parent = program;
  const walked: string[] = [];
  for (const part of path) {
    walked.push(part);
    const existing = parent.commands.find((command) => command.name() === part);
    if (existing) {
      parent = existing;
      continue;
    }
    const next = forwardGlobalOptions(
      helpOnBareInvocation(usageExitCode(new Command(part))),
    ).showHelpAfterError();
    // A flag typed between a group and its subcommand is parsed by the group, so it takes `--no-input`.
    // Positional options, which `addCommand` does not copy from the program, keep the group to what
    // comes before its subcommand: otherwise it would also take a `--no-input` typed after it, which
    // a custom command declaring its own flag of that name reads as the negation of `input`.
    next.enablePositionalOptions().addOption(noInputOption());
    // A group is created as the parent of its first command, so this is the only moment it can be
    // described: Commander never revisits it, and an undescribed group is a bare name in --help.
    const description = groupDescription(groups, walked);
    if (description) next.description(description);
    parent.addCommand(next);
    parent = next;
  }
  return parent;
};

/** How many words each program's `parseOptions` was handed: every word typed after the binary. */
const TYPED_WORDS = new WeakMap<Command, number>();

/**
 * Makes a command that only groups others answer a bare invocation (`<binary>`, `<binary> <group>`)
 * with its help on stdout and exit 0, as a successful run: asking a group for nothing is asking for
 * its help, and an "is it installed" check (`<binary> >/dev/null`) or a script capturing the help
 * reads it as success. Commander would print it to stderr and exit 1 (`usageExitCode` reports 2).
 *
 * Commander calls `help({ error: true })` for that case, and also when the command was given only
 * options or an unknown help topic (`help <topic>`). `error` is dropped only when every word typed
 * after the binary names the commands on the way to this one, the bare case alone. So a flag typed
 * anywhere without a subcommand after it (`<binary> --format json`, `<binary> --format json widgets`,
 * `<binary> widgets --format json`), an unknown command, topic or flag all still exit 2. The count is
 * the words the program parsed (`TYPED_WORDS`), not `command.args`: the program parses its own
 * global flags and leaves them out of every `args`. Extension code that calls `help({ error: true })` on
 * the program before it has parsed anything gets the bare answer too; `command.error(...)` is the way
 * to fail with a message.
 *
 * This and `forwardGlobalOptions` replace `parseOptions` and `help` on the instance, which relies on
 * Commander calling both through `this` (as 14.x does); `runtime.test.ts` and
 * `group-global-flags-cli.test.ts` fail if a Commander release stops doing so.
 */
const helpOnBareInvocation = (command: Command): Command => {
  const parseOptions = command.parseOptions.bind(command);
  command.parseOptions = (args: string[]) => {
    if (!command.parent) TYPED_WORDS.set(command, args.length);
    return parseOptions(args);
  };
  const help = command.help.bind(command) as (context?: unknown) => never;
  /** How many commands sit above `command`: the words a bare invocation of it types. */
  const depth = (from: Command): number => (from.parent ? depth(from.parent) + 1 : 0);
  command.help = ((context?: unknown): never => {
    const bare = (TYPED_WORDS.get(rootCommand(command)) ?? 0) === depth(command) && command.args.length === 0;
    return help(
      typeof context === 'object' && context !== null && bare ? { ...context, error: false } : context,
    );
  }) as Command['help'];
  return command;
};

/**
 * Lets a global flag typed between a group and its subcommand (`<binary> widgets --format json list`)
 * reach the subcommand.
 *
 * A group registers none of the program's flags, so Commander would refuse the flag there as
 * unknown, while every generated command registers its own copy so the flag works before or after
 * the verb. Each such flag (and the value it takes) is moved from before the subcommand to just after
 * its name, where the subcommand parses it as if it had been typed there. A nested group moves it
 * again, one level down. A flag the group declares itself (its help flag, say) stays with the
 * group, and a flag the subcommand does not declare is left where it was, so a hand-written command
 * without the copies fails as unknown rather than seeing an option it never registered.
 */
const forwardGlobalOptions = (group: Command): Command => {
  const parseOptions = group.parseOptions.bind(group);
  group.parseOptions = (args: string[]) => parseOptions(forwardedGlobalArgs(group, args));
  return group;
};

// The program a command hangs under: its name is the binary a user types, its options the global flags.
const rootCommand = (command: Command): Command => (command.parent ? rootCommand(command.parent) : command);

/** `args`, with each global flag typed before the group subcommand moved to just after its name. */
const forwardedGlobalArgs = (group: Command, args: readonly string[]): string[] => {
  const globals = rootCommand(group).options;
  /** The option `word` names among `options`, matching `--name=value` by its name. */
  const named = (
    options: readonly Command['options'][number][],
    word: string,
  ): Command['options'][number] | undefined => {
    const equals = word.startsWith('--') ? word.indexOf('=') : -1;
    const name = equals > 2 ? word.slice(0, equals) : word;
    return options.find((option) => option.long === name || option.short === name);
  };
  /** The subcommand `word` names, if it names one. */
  const childNamed = (word: string, scope: Command = group): Command | undefined =>
    word.startsWith('-')
      ? undefined
      : scope.commands.find((command) => command.name() === word || command.aliases().includes(word));
  /** The command at the end of the group chain `words` names below `group`: the one that will parse a forwarded flag. */
  const leafNamed = (words: readonly string[]): Command | undefined => {
    let scope = group;
    let rest = words;
    for (;;) {
      const at = rest.findIndex((word) => childNamed(word, scope) !== undefined);
      if (at < 0) return undefined;
      const child = childNamed(rest[at] as string, scope) as Command;
      if (child.commands.length === 0) return child;
      scope = child;
      rest = rest.slice(at + 1);
    }
  };
  // Each global flag met before the subcommand, with the value word it took, in typed order.
  const flags: { readonly words: readonly string[]; readonly flag: string }[] = [];
  const kept: string[] = [];
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index] as string;
    if (arg === '--') break;
    const child = childNamed(arg);
    if (child) {
      // A child group passes the flags on in turn; a command takes only those it declares.
      const forwarded = flags.filter(
        ({ flag }) => child.commands.length > 0 || named(child.options, flag) !== undefined,
      );
      if (forwarded.length === 0) return [...args];
      const left = flags.filter((entry) => !forwarded.includes(entry)).flatMap(({ words }) => words);
      return [...kept, ...left, arg, ...forwarded.flatMap(({ words }) => words), ...args.slice(index + 1)];
    }
    const global =
      arg.startsWith('-') && named(group.options, arg) === undefined ? named(globals, arg) : undefined;
    if (!global) {
      kept.push(arg);
      continue;
    }
    // A value-taking flag spelled without `=` takes the next word with it, by the parsing command's rule.
    const target = leafNamed(args.slice(index + 1));
    const parser = (target === undefined ? undefined : named(target.options, arg)) ?? global;
    const next = args[index + 1];
    const takesNext =
      !arg.includes('=') &&
      next !== undefined &&
      (parser.required || (parser.optional && !next.startsWith('-')));
    flags.push({ flag: arg, words: takesNext ? [arg, next] : [arg] });
    if (takesNext) index += 1;
  }
  return [...args];
};

// Matched on the full walked path rather than the last segment, so a nested group is described by
// the resource it was actually built from and two resources sharing a leaf name cannot collide.
const groupDescription = (
  groups: readonly CliCommandGroup[] | undefined,
  path: readonly string[],
): string | undefined =>
  groups?.find(
    (group) =>
      group.commandPath.length === path.length &&
      group.commandPath.every((part, index) => part === path[index]),
  )?.description;

const runGeneratedCommand = async (
  SDK: CreateProgramOptions['SDK'],
  clientOptions: readonly CliClientOptionDefinition[],
  definition: CliCommandDefinition,
  command: Command,
  positionalValues: readonly unknown[],
  selection: EnvironmentSelection,
  auth: CliAuthDefinition | undefined,
): Promise<void> => {
  const rootOptions = command.optsWithGlobals<GlobalOptions>();
  const commandOptions = command.opts<GlobalOptions>();
  // Resolved before the request is set up, not inside the try below: a rejected `--environment`
  // is a usage error reported by Commander, and running it through the catch that classifies API
  // failures would re-report it as one.
  const environment = resolveEnvironment(rootOptions, command, selection);
  const maxItems = definition.iterable ? normalizeMaxItems(commandOptions.maxItems) : undefined;
  const { transform, transformError } = transformPaths(command);
  const outputOptions: OutputOptions = {
    format: normalizeFormat(commandOptions.format ?? rootOptions.format, 'auto'),
    title: definition.commandPath.join(' '),
    ...(transform ? { transform } : {}),
    ...(commandOptions.rawOutput || rootOptions.rawOutput ? { rawOutput: true } : {}),
    ...(maxItems !== undefined ? { maxItems } : {}),
  };
  const errorOptions: OutputOptions = {
    format: normalizeFormat(commandOptions.formatError ?? rootOptions.formatError, 'auto'),
    ...(transformError ? { transform: transformError } : {}),
    ...(commandOptions.rawOutput || rootOptions.rawOutput ? { rawOutput: true } : {}),
  };

  // Taken and cleared first, before anything can end the action early (a skipping hook, a declined
  // confirmation): Commander restores option values before it parses again, and the log has to
  // start over with them or a cancelled run would leak its items into the next one.
  const occurrences = itemFlagOccurrences.get(command)?.splice(0) ?? [];
  try {
    checkTypedValues(definition, command.opts<Record<string, unknown>>(), positionalValues, occurrences);
    reserveStdinForClientOptions(rootOptions, command, clientOptions);
    const call = await callArguments(
      definition,
      command.opts<Record<string, unknown>>(),
      positionalValues,
      Boolean(commandOptions.stdin || rootOptions.stdin),
      !(commandOptions.noStdinFiles || rootOptions.noStdinFiles),
      occurrences,
    );

    // Required positionals are validated here (not by Commander) because each one may also be
    // supplied through its flag spelling or stdin; `call.params` has all sources merged.
    for (const param of definition.positional) {
      if (param.required && !hasInput(call.params, param.paramKey)) {
        command.error("error: missing required argument '" + param.name + "'", { exitCode: 2 });
      }
    }
    // Flags are checked after merging too: Commander cannot see values supplied on stdin.
    for (const flag of definition.flags) {
      if (!flag.required || flag.objectPath || hasInput(call.params, flag.paramKey)) continue;
      if (flag.location === 'body' && !definition.bodyRequired && !call.bodyPresent) continue;
      if (flag.paramKey === definition.bodyParamKey && hasInput(call.params, 'body')) continue;
      command.error(
        "error: required option '--" +
          flag.name +
          (flag.valueKind === 'boolean' ? '' : ' <value>') +
          "' not specified",
        { exitCode: 2 },
      );
    }
    if (definition.bodyRequired && !call.bodyPresent) {
      command.error('error: missing required request body; supply body flags or pipe JSON on stdin', {
        exitCode: 2,
      });
    }
    const rawCapture = rawResponseCapture(
      outputOptions.format === 'raw' && definition.transport === 'http' && !definition.streaming,
    );

    const client = buildClient(
      SDK,
      rawCapture.clientOptions(
        await sdkClientOptions(rootOptions, command, clientOptions, definition, environment, auth),
      ),
      clientOptions,
      environment,
    );
    const method = sdkMethod(client, definition);
    const result = method(...call.args);

    if (definition.transport === 'websocket') {
      await handleWebSocket(result, call.params, outputOptions);
      return;
    }

    if (rawCapture.armed) {
      const resolved = await Promise.resolve(result).catch((error: unknown) => {
        rawCapture.discard();
        throw error;
      });
      await writeRawResponse(
        rawCapture.response(),
        rawCapture.contentType(),
        definition.iterable ? pageEnvelope(resolved) : resolved,
        outputOptions,
      );
      rawCapture.discard();
      return;
    }

    if (definition.iterable && !definition.streaming) {
      await writePaginated(result, outputOptions);
      return;
    }

    const resolved = await result;
    if (definition.streaming) {
      await writeIterable(resolved, outputOptions);
      return;
    }

    await writeOutput(resolved, outputOptions);
  } catch (error) {
    if (error instanceof FlagValueError) command.error('error: ' + error.message, { exitCode: 2 });
    await writeError(error, errorOptions, clientOptions, SDK, environment);
    process.exitCode = errorExitCode(error, SDK);
  }
};

// The SDK's logger for a `--debug` run. Its default, `console`, writes `info` and `debug` lines to
// standard output, where they would land in the command result a script reads (`--debug | jq`) or
// in a download's bytes. Diagnostics belong on stderr.
const STDERR_LOGGER = {
  error: console.error,
  warn: console.error,
  info: console.error,
  debug: console.error,
};

const sdkClientOptions = async (
  options: GlobalOptions,
  command: Command,
  clientOptions: readonly CliClientOptionDefinition[],
  definition: CliCommandDefinition,
  environment: string | undefined,
  auth: CliAuthDefinition | undefined,
): Promise<Record<string, unknown>> => {
  // Forward configured client-option flags (auth keys, org headers, etc.) to the embedded SDK
  // using the SDK-facing camelCased key. Only forward values that were explicitly set so the
  // SDK's own env-var fallback keeps working when no CLI flag was passed.
  const rootOptions = options as unknown as Record<string, unknown>;
  const commandOptions = command.opts<Record<string, unknown>>();
  const forwarded: Record<string, unknown> = {};
  reserveStdinForClientOptions(options, command, clientOptions);
  for (const option of clientOptions) {
    const commandValue = commandOptions[option.optionKey];
    const value = commandValue === undefined ? rootOptions[option.optionKey] : commandValue;
    if (value === undefined) continue;
    // A credential is exactly the kind of value that belongs in a file rather than in shell
    // history, so a client option reads `@path` like any other flag. It never reaches the
    // structured decoding below it: an SDK client option is always a scalar.
    forwarded[option.sdkKey] = typeof value === 'string' ? clientOptionValue(value, option) : value;
  }
  const typed = new Set(Object.keys(forwarded));
  await applyStoredCredentials(
    forwarded,
    clientOptions,
    definition.authClientKeyRequirements,
    auth,
    options.baseUrl,
    environment,
  );
  withholdOtherCredentials(forwarded, typed, clientOptions, definition);
  return {
    ...(options.baseUrl?.trim() ? { baseURL: options.baseUrl.trim() } : {}),
    ...(environment !== undefined ? { environment, baseURL: null } : {}),
    ...(options.timeout ? { timeout: Number(options.timeout) } : {}),
    ...(options.maxRetries ? { maxRetries: Number(options.maxRetries) } : {}),
    ...(options.debug ? { logLevel: 'debug', logger: STDERR_LOGGER } : {}),
    ...forwarded,
    defaultHeaders: {
      'X-Scalar-Lang': 'cli',
      'X-Scalar-Runtime': 'cli',
      'X-Scalar-CLI-Command': commandPathOf(command).join(' '),
    },
  };
};

// The path below the program as Commander registered it: an alias resolves to its command's name.
const commandPathOf = (command: Command): string[] => {
  const path: string[] = [];
  for (let current: Command | null = command; current?.parent; current = current.parent)
    path.unshift(current.name());
  return path;
};

const applyStoredCredentials = async (
  forwarded: Record<string, unknown>,
  clientOptions: readonly CliClientOptionDefinition[],
  authClientKeyRequirements: readonly (readonly string[])[],
  auth: CliAuthDefinition | undefined,
  baseUrl: string | undefined,
  environment: string | undefined,
): Promise<void> => {
  if (!auth) return;
  if (authClientKeyRequirements.length === 0) return;
  const hasExplicitValue = (option: CliClientOptionDefinition): boolean =>
    suppliedByCaller(forwarded, option);
  const explicit = authClientKeyRequirements.find((keys) =>
    keys.every((key) => {
      const option = clientOptions.find((candidate) => candidate.clientKey === key);
      return option !== undefined && hasExplicitValue(option);
    }),
  );
  if (explicit) return;
  const stored = await storedCredentials(auth, credentialBaseUrl(auth, baseUrl, environment));
  const isSatisfiable = (keys: readonly string[]): boolean =>
    keys.every((key) => {
      const option = clientOptions.find((candidate) => candidate.clientKey === key);
      if (!option) return false;
      return hasExplicitValue(option) || (typeof stored[key] === 'string' && stored[key] !== '');
    });
  const selected =
    authClientKeyRequirements.find((keys) => isSatisfiable(keys)) ?? authClientKeyRequirements[0] ?? [];
  const pending = clientOptions.filter(
    (option) => option.auth && selected.includes(option.clientKey) && !hasExplicitValue(option),
  );
  for (const option of pending) {
    // Own-property lookup only: the store is a JSON file, so a key like "constructor"
    // would otherwise resolve to something off Object.prototype rather than a credential.
    if (!Object.prototype.hasOwnProperty.call(stored, option.clientKey)) continue;
    const value = stored[option.clientKey];
    if (typeof value === 'string' && value) forwarded[option.sdkKey] = value;
  }
};

// Whether a flag (already forwarded) or a non-blank environment variable supplies this option.
const suppliedByCaller = (forwarded: Record<string, unknown>, option: CliClientOptionDefinition): boolean =>
  forwarded[option.sdkKey] !== undefined || Boolean(option.env && (process.env[option.env] ?? '').trim());

// Withholds the credentials outside the security alternative this request satisfies: those that would
// overwrite one inside it, or every one when the client sends only the alternative it selects.
const withholdOtherCredentials = (
  forwarded: Record<string, unknown>,
  typed: ReadonlySet<string>,
  clientOptions: readonly CliClientOptionDefinition[],
  definition: CliCommandDefinition,
): void => {
  if (definition.authSendsEvery) return;
  if (definition.transport === 'websocket') return;
  const supplied = (key: string): boolean => {
    const option = clientOptions.find((candidate) => candidate.clientKey === key);
    return option !== undefined && suppliedByCaller(forwarded, option);
  };
  const fromFlags = (key: string): boolean => {
    const option = clientOptions.find((candidate) => candidate.clientKey === key);
    return option !== undefined && typed.has(option.sdkKey);
  };
  const selected =
    definition.authClientKeyRequirements.find((keys) => keys.every(fromFlags)) ??
    definition.authClientKeyRequirements.find((keys) => keys.every(supplied) && keys.some(fromFlags)) ??
    definition.authClientKeyRequirements.find((keys) => keys.every(supplied));
  if (!selected) return;
  const taken = new Set(
    clientOptions.flatMap((option) =>
      selected.includes(option.clientKey) && option.authLocation ? [option.authLocation] : [],
    ),
  );
  for (const option of clientOptions) {
    if (!option.auth || selected.includes(option.clientKey)) continue;
    if (definition.authSendsSelected || (option.authLocation && taken.has(option.authLocation)))
      forwarded[option.sdkKey] = null;
  }
};

const sdkMethod = (
  client: Record<string, unknown>,
  definition: CliCommandDefinition,
): ((...args: unknown[]) => unknown) => {
  let target: unknown = client;
  for (const resource of definition.resourcePath) {
    target = (target as Record<string, unknown>)[resource];
  }
  const method = (target as Record<string, unknown>)[definition.methodName];
  if (typeof method !== 'function') {
    throw new Error(
      'Generated CLI could not find SDK method ' +
        [...definition.resourcePath, definition.methodName].join('.'),
    );
  }
  return method.bind(target) as (...args: unknown[]) => unknown;
};

/** Inherited names such as constructor are not inputs the caller supplied. */
const hasInput = (params: Record<string, unknown>, key: string): boolean =>
  Object.hasOwn(params, key) && params[key] !== undefined;

const callArguments = async (
  definition: CliCommandDefinition,
  options: Record<string, unknown>,
  positionalValues: readonly unknown[],
  waitForStdin: boolean,
  stdinFiles: boolean,
  occurrences: readonly FlagOccurrence[] = [],
): Promise<{
  readonly args: readonly unknown[];
  readonly params: Record<string, unknown>;
  readonly bodyPresent: boolean;
}> => {
  const positionalParams: Record<string, unknown> = Object.create(null);
  definition.positional.forEach((param, index) => {
    // `optionKey` is only this positional's when it was given a flag spelling. Without one the key
    // belongs to whatever took the name — a `--environment` selector, say — and reading it would
    // fill the path param with that flag's value and satisfy the required-argument check below.
    const value =
      positionalValues[index] ??
      (param.flagName === undefined || !hasInput(options, param.optionKey)
        ? undefined
        : options[param.optionKey]);
    if (value !== undefined)
      positionalParams[param.paramKey] = coerceValue(
        value,
        param.valueKind,
        undefined,
        param.name,
        POSITIONAL_VALUE,
      );
  });

  const flagParams: Record<string, unknown> = Object.create(null);
  for (const flag of definition.flags) {
    if (flag.objectPath || flag.arrayItemParent) continue;
    const value = hasInput(options, flag.optionKey) ? options[flag.optionKey] : undefined;
    if (value !== undefined)
      flagParams[flag.paramKey] = coerceValue(
        value,
        flag.valueKind,
        flag.itemKind,
        '--' + flag.name,
        flagCoerceOptions(flag),
      );
  }

  // Dotted leaf flags (e.g. `--address.city`) are applied after the JSON-blob flag for the same
  // param so an explicit leaf value always overrides the corresponding blob field.
  for (const flag of definition.flags) {
    if (!flag.objectPath || flag.objectPath.length === 0 || flag.arrayItem) continue;
    const value = hasInput(options, flag.optionKey) ? options[flag.optionKey] : undefined;
    if (value === undefined) continue;
    flagParams[flag.paramKey] = setNestedValue(
      flagParams[flag.paramKey],
      flag.objectPath,
      coerceValue(value, flag.valueKind, flag.itemKind, '--' + flag.name, flagCoerceOptions(flag)),
    );
  }

  // An array of objects with dotted item flags is rebuilt from its occurrences in the order they
  // were typed; see `objectArrayValue`.
  for (const flag of definition.flags) {
    if (!flag.arrayItemParent) continue;
    const members = definition.flags.filter(
      (member) =>
        member === flag ||
        (member.arrayItem && member.location === flag.location && member.paramKey === flag.paramKey),
    );
    const keys = new Set(members.map((member) => member.optionKey));
    const typed = occurrences.filter((occurrence) => keys.has(occurrence.optionKey));
    if (typed.length > 0) flagParams[flag.paramKey] = objectArrayValue(flag, members, typed);
  }

  const stdin = await readStdinValue(waitForStdin);
  const stdinParams = expandPipedFileArgs(
    definition,
    wholeBodyStdinParams(definition, stdin),
    { ...flagParams, ...positionalParams },
    stdinFiles,
  );
  // Whether stdin was a single value rather than an object of inputs, which `readStdinValue` wraps as `body`.
  const pipedValue = stdin !== undefined && PIPED_VALUES.has(stdin);
  const params = mergeObjects(stdinParams, { ...flagParams, ...positionalParams });
  const positionalArgs = definition.positional.map((param) =>
    hasInput(params, param.paramKey) ? params[param.paramKey] : undefined,
  );
  // A positional path param is handed to the SDK method as a leading argument, and the method
  // never destructures it back out of `params` — only the path params it did *not* take
  // positionally are pulled out there. Leaving it in `params` makes it fall through the
  // method's `...query` / `...body` rest and reach the wire a second time, as
  // `/version/1.0.0?semver=1.0.0` or as a `namespace` field in a body that has no such field.
  //
  // Dropping it cannot remove a field the call needs: a positional whose name collides with a
  // params field is already disambiguated when the command table is built (a body `slug` beside
  // a path one leaves the positional as `slug2`), so the two never share a key.
  const omitted = definition.positional.map((param) => param.paramKey);
  if (definition.transport === 'websocket') omitted.push('send');
  const dropped = definition.bodyless ? undeclaredParamKeys(params, definition) : [];
  if (dropped.length > 0) warnDroppedKeys(dropped, pipedValue);
  const sdkParams = omitParams(params, [...omitted, ...dropped]);
  // Query/header input alone does not activate an optional body. An empty stdin object is an
  // explicit body; for required bodies stdin may also supply the empty remainder after query/header fields.
  const nonBodyKeys = new Set(
    [...definition.positional, ...definition.flags.filter((flag) => flag.location !== 'body')].map(
      (flag) => flag.paramKey,
    ),
  );
  const bodyPresent =
    definition.bodyParamKey !== undefined
      ? hasInput(params, definition.bodyParamKey) || hasInput(params, 'body')
      : Object.keys(sdkParams).some((key) => !nonBodyKeys.has(key)) ||
        (stdin !== undefined && (definition.bodyRequired === true || Object.keys(stdin).length === 0));

  if (definition.callShape === 'options')
    return { args: [...positionalArgs, undefined], params, bodyPresent };
  if (definition.callShape === 'body')
    return {
      args: [...positionalArgs, bodyValue(sdkParams, definition, pipedValue), undefined],
      params,
      bodyPresent,
    };
  return { args: [...positionalArgs, paramsValue(sdkParams, definition), undefined], params, bodyPresent };
};

/**
 * Names on stderr the piped keys a command without a request body leaves out. Each key is quoted
 * and its control characters escaped: it is input, and stderr is usually a terminal. A piped value
 * that is not an object reaches here as the `body` key `readStdinValue` wrapped it in, a key the
 * user never typed, so it is reported as the piped value instead.
 */
const warnDroppedKeys = (keys: readonly string[], pipedValue: boolean): void => {
  const names = keys.map((key) => escapeControls(JSON.stringify(key))).join(', ');
  const what = pipedValue
    ? 'the piped value was'
    : 'piped ' + (keys.length === 1 ? 'key ' + names + ' was' : 'keys ' + names + ' were');
  process.stderr.write('warning: this command sends no request body, so ' + what + ' not sent\n');
};

/** Keys of `params` that no flag or positional of the command declares, which only stdin supplies. */
const undeclaredParamKeys = (params: Record<string, unknown>, definition: CliCommandDefinition): string[] => {
  const declared = new Set([...definition.positional, ...definition.flags].map((flag) => flag.paramKey));
  return Object.keys(params).filter((key) => !declared.has(key));
};

/** Normalize a bare stdin object onto the same whole-body key as its blob flag. */
const wholeBodyStdinParams = (
  definition: CliCommandDefinition,
  stdin: Record<string, unknown> | undefined,
): Record<string, unknown> => {
  const key = definition.bodyParamKey;
  if (stdin === undefined) return {};
  if (key === undefined || hasInput(stdin, key)) return stdin;
  if (hasInput(stdin, 'body')) return { ...omitParams(stdin, ['body']), [key]: stdin.body };
  const nonBodyKeys = [
    ...definition.positional,
    ...definition.flags.filter((flag) => flag.location !== 'body'),
  ].map((flag) => flag.paramKey);
  const body = omitParams(stdin, nonBodyKeys);
  // Query/header input on its own must not invent a missing whole-body blob.
  if (Object.keys(body).length === 0 && Object.keys(stdin).length > 0) return stdin;
  return {
    ...Object.fromEntries(Object.entries(stdin).filter(([name]) => nonBodyKeys.includes(name))),
    [key]: body,
  };
};

/**
 * Reads the files a piped JSON or YAML document names, the way a nested `@` in a JSON blob flag does:
 * every string in it that is a file argument (`@path`, `@file://…`, `@data://…`) becomes the file, as
 * text, or base64 for a binary file, whatever the field kind, and `\@` stays a literal `@`. `@-` is
 * refused, since the document itself was standard input. Only the strings of the document itself are
 * walked: a `@` inside a file it names is data (see `FlagValueOrigin`).
 *
 * The pipe is trusted as far as the command line is, so data piped from somewhere the caller does not
 * control can name local files. `enabled` is false under `--no-stdin-files`, which leaves every piped
 * value as written, and only regular files are read, so a piped `@/dev/zero` or FIFO cannot hang the
 * command.
 *
 * A top-level upload key takes a piped `@path` the way its flag takes one, as a stream of the file;
 * a value without the `@` stays as written, with a `\@` escape dropped. Every other key is left as
 * piped when nothing would send its expanded value the way a flag would: a path param (a file never
 * names a resource), a signed-upload file or byte-output path (its flag reads or writes the file
 * itself), the whole top-level key that holds a nested upload (the leaf flag streams the file, where
 * the generic read would send base64 text), a signing key (its flag trims the trailing newline the
 * generic read keeps), a key a flag or positional overrides (`overrides`, laid over the pipe key by
 * key), a union body the member flags replace or a top-level member of it one of them overrides
 * (`bodyOverrides`, laid over the piped body the same way), and a key a command without a request
 * body drops. Reading those would open files nothing sends, and fail on a missing one.
 */
const expandPipedFileArgs = (
  definition: CliCommandDefinition,
  params: Record<string, unknown>,
  overrides: Record<string, unknown>,
  enabled: boolean,
  bodyOverrides?: Record<string, unknown>,
): Record<string, unknown> => {
  if (!enabled) return params;
  /** Whether a flag stands for a whole top-level key rather than a dotted leaf inside one. */
  const topLevel = (flag: CliFlagDefinition): boolean => !flag.objectPath || flag.objectPath.length === 0;
  const uploads = new Set(
    definition.flags
      .filter((flag) => topLevel(flag) && (flag.valueKind === 'file' || flag.itemKind === 'file'))
      .map((flag) => flag.paramKey),
  );
  const kept = new Set(
    [
      ...definition.positional,
      ...definition.flags.filter(
        (flag) =>
          flag.location === 'path' ||
          (!topLevel(flag) && (flag.valueKind === 'file' || flag.itemKind === 'file')),
      ),
    ].map((flag) => flag.paramKey),
  );
  const declared = new Set([...definition.positional, ...definition.flags].map((flag) => flag.paramKey));
  /** Whether a piped key goes on exactly as written: see the list above. */
  const left = (key: string): boolean =>
    kept.has(key) || hasInput(overrides, key) || (definition.bodyless === true && !declared.has(key));
  /**
   * One piped upload value: a `@path` string, or a list of them, opened as its flag opens one. Any
   * other string is text, with a `\@` escape dropped.
   */
  const upload = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(upload);
    if (typeof value !== 'string') return value;
    return fileArgRest(value) === undefined
      ? unescapeFileArg(value)
      : uploadStream(value, PIPED_INPUT_LABEL, true);
  };
  /** One piped top-level key, with its files read unless it is left as written. */
  const expand = (key: string, value: unknown): unknown => {
    if (left(key)) return value;
    if (uploads.has(key)) return upload(value);
    if (bodyOverrides === undefined || key !== definition.bodyParamKey)
      return expandFileArgs(value, PIPED_INPUT_LABEL, true);
    if (!isPlainObject(value)) return value;
    return Object.fromEntries(
      Object.entries(value).map(([member, item]) => [
        member,
        hasInput(bodyOverrides, member) ? item : expandFileArgs(item, PIPED_INPUT_LABEL, true),
      ]),
    );
  };
  return Object.fromEntries(Object.entries(params).map(([key, value]) => [key, expand(key, value)]));
};

/** How a file-argument failure in piped input names its source, since no flag spelled the path. */
const PIPED_INPUT_LABEL = 'piped input';

const paramsValue = (params: Record<string, unknown>, definition: CliCommandDefinition): unknown => {
  if (definition.bodyParamKey === undefined) return params;
  const body = hasInput(params, definition.bodyParamKey) ? params[definition.bodyParamKey] : undefined;
  if (body === undefined) return params;
  // Scoped union bodies with headers are typed as the params root. A `--body` JSON blob therefore
  // needs to sit beside header/query flags, or be passed as the root when it cannot be merged.
  if (!isPlainObject(body)) return body;
  return mergeObjects(body, omitParams(params, [definition.bodyParamKey]));
};

const bodyValue = (
  params: Record<string, unknown>,
  definition: CliCommandDefinition,
  pipedValue = false,
): unknown => {
  // A non-flattenable body is forwarded as a single value: the SDK method takes that param
  // directly, so return it bare. Its dotted leaf flags (`--payload.city`) share this key and have
  // already been merged into the param value, so counting body flags would wrongly treat one
  // logical body as many and re-wrap it under the param key. `params.body` covers a bare value
  // piped via stdin.
  if (definition.bodyParamKey !== undefined) {
    if (hasInput(params, definition.bodyParamKey)) return params[definition.bodyParamKey];
    if (hasInput(params, 'body')) return params.body;
  }
  // A flattenable body is reassembled from its per-property flags into a single object. Leaf flags
  // share their parent property key, so keying by paramKey collapses them back onto that property.
  const bodyFlags = definition.flags.filter((flag) => flag.location === 'body' && flag.paramKey !== 'send');
  const body: Record<string, unknown> = Object.create(null);
  for (const flag of bodyFlags) {
    if (hasInput(params, flag.paramKey)) body[flag.paramKey] = params[flag.paramKey];
  }
  for (const key of undeclaredParamKeys(params, definition)) {
    if (!(pipedValue && key === 'body')) body[key] = params[key];
  }
  return Object.keys(body).length > 0 ? body : params;
};

/** The wrappers `readStdinValue` makes for a piped value that is not an object, told apart from an object with a `body` key. */
const PIPED_VALUES = new WeakSet<object>();

/** Preserve absence so an explicitly piped empty body can satisfy a required request body. */
const readStdinValue = async (waitForInput = false): Promise<Record<string, unknown> | undefined> => {
  // A `@-` flag already took standard input, so there is nothing left to parse as flags. `--stdin`
  // promised input here as well, and the two cannot both have it.
  const fileArgReader = stdinFileArgReader();
  if (fileArgReader !== undefined) {
    if (waitForInput)
      throw new FlagValueError('--stdin: standard input was already read by ' + fileArgReader);
    return undefined;
  }
  if (processStdin.isTTY) return undefined;
  const source = await readStdinSource(waitForInput);
  if (!source) return undefined;
  const parsed = parseStructuredValue(source);
  if (parsed && typeof parsed === 'object' && !Array.isArray(parsed))
    return parsed as Record<string, unknown>;
  const wrapper = { body: parsed };
  PIPED_VALUES.add(wrapper);
  return wrapper;
};

/** Detect automatic input without hanging on a parent process that leaves an empty pipe open. */
const readStdinSource = async (waitForInput: boolean): Promise<string> => {
  if (processStdin.readableEnded) return '';
  const chunks: Buffer[] = [];
  const done = new Promise<string>((resolve, reject) => {
    let initialTimer: ReturnType<typeof setTimeout> | undefined;
    let initialImmediate: ReturnType<typeof setImmediate> | undefined;
    /** Release listeners and the initial deadline on every completion path. */
    const cleanup = () => {
      clearTimeout(initialTimer);
      clearImmediate(initialImmediate);
      processStdin.off('data', onData);
      processStdin.off('end', onEnd);
      processStdin.off('error', onError);
      processStdin.pause();
    };
    /** Once bytes arrive, wait through EOF so slow or multi-chunk JSON is never truncated. */
    const onData = (chunk: Buffer | string) => {
      clearTimeout(initialTimer);
      clearImmediate(initialImmediate);
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    };
    /** Both EOF and an idle automatic-input pipe complete with the bytes collected so far. */
    const onEnd = () => {
      cleanup();
      resolve(Buffer.concat(chunks).toString('utf8').trim());
    };
    /** Propagate read errors after releasing the stream. */
    const onError = (error: Error) => {
      cleanup();
      reject(error);
    };
    /** Give ready pipe reads a poll turn before an overdue timer can declare input absent. */
    const onIdle = () => {
      initialImmediate = setImmediate(() => {
        if (chunks.length === 0) onEnd();
      });
    };
    processStdin.on('data', onData);
    processStdin.on('end', onEnd);
    processStdin.on('error', onError);
    // Node subprocess defaults leave stdin open. Only --stdin promises that a producer will write.
    if (!waitForInput) initialTimer = setTimeout(onIdle, 25);
  });
  processStdin.resume();
  return done;
};

// An empty argument is an empty STRING, not YAML's empty document. `--tag ''` asks for one
// empty tag; parsing it as YAML answers `null`, which the request builder then refuses
// ("Received null for "tags[]""). Only the empty case is special-cased: `--tag null` still
// means null, and every other value keeps the JSON-then-YAML reading.
const parseStructuredValue = (source: string): unknown => {
  if (source === '') return source;
  try {
    return JSON.parse(source);
  } catch {
    return parseYaml(source);
  }
};

const setNestedValue = (
  target: unknown,
  path: readonly string[],
  value: unknown,
): Record<string, unknown> => {
  // Each level treats spec-derived keys as data, including __proto__.
  const root: Record<string, unknown> = Object.assign(
    Object.create(null),
    isPlainObject(target) ? target : {},
  );
  let cursor = root;
  for (const segment of path.slice(0, -1)) {
    const existing = cursor[segment];
    const next: Record<string, unknown> = Object.assign(
      Object.create(null),
      isPlainObject(existing) ? existing : {},
    );
    cursor[segment] = next;
    cursor = next;
  }
  const leaf = path.at(-1);
  if (leaf !== undefined) cursor[leaf] = value;
  return root;
};

/** One typed occurrence of an array-of-objects flag or of one of its dotted item flags. */
type FlagOccurrence = { readonly optionKey: string; readonly value: unknown };

// Filled while Commander parses a generated command; read and cleared by its action.
const itemFlagOccurrences = new WeakMap<Command, FlagOccurrence[]>();

// Replays an array-of-objects flag and its dotted item flags in the order they were typed:
//   - an occurrence of the flag itself appends whole items (one object, or every item of an array);
//   - a dotted flag sets its field on the last item, unless that item already has the field (or
//     is not an object), in which case it starts a new item holding only that field.
// So `--item.sku A --item.qty 2 --item.sku B` is two items, and
// `--item '{sku: A}' --item.qty 2` fills the item the blob appended.
// Repeating a field is the only way to say "next item" without a blob, which is why a leaf never
// overwrites one: the last value typed for a field always lands in a new item instead.
const objectArrayValue = (
  parent: CliFlagDefinition,
  members: readonly CliFlagDefinition[],
  occurrences: readonly FlagOccurrence[],
): unknown => {
  const byKey = new Map(members.map((member) => [member.optionKey, member]));
  // Only whole items: the lone `null` of a nullable array keeps meaning the array itself.
  if (occurrences.every((occurrence) => occurrence.optionKey === parent.optionKey)) {
    return coerceValue(
      occurrences.map((occurrence) => occurrence.value),
      'array',
      'object',
      '--' + parent.name,
      flagCoerceOptions(parent),
    );
  }
  const items: unknown[] = [];
  for (const occurrence of occurrences) {
    const flag = byKey.get(occurrence.optionKey);
    if (!flag) continue;
    if (flag === parent) {
      items.push(...(coerceValue([occurrence.value], 'array', 'object', '--' + parent.name) as unknown[]));
      continue;
    }
    const field = flag.objectPath?.[0];
    if (field === undefined) continue;
    // A bare boolean flag fires its event without a value.
    const value =
      occurrence.value === undefined
        ? true
        : coerceValue(
            occurrence.value,
            flag.valueKind,
            flag.itemKind,
            '--' + flag.name,
            flagCoerceOptions(flag),
          );
    const last = items.at(-1);
    if (isPlainObject(last) && !Object.hasOwn(last, field))
      items[items.length - 1] = setNestedValue(last, [field], value);
    else items.push(setNestedValue(undefined, [field], value));
  }
  return items;
};

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);

const mergeObjects = (
  base: Record<string, unknown>,
  overlay: Record<string, unknown>,
): Record<string, unknown> => ({
  ...base,
  ...Object.fromEntries(Object.entries(overlay).filter(([, value]) => value !== undefined)),
});

const omitParams = (params: Record<string, unknown>, names: readonly string[]): Record<string, unknown> => {
  const out = { ...params };
  for (const name of names) delete out[name];
  return out;
};

// A file argument is spelled `@path`, the spelling curl and the reference CLIs already use, so a
// command written against one of those keeps working here. A command line carries a path but never
// the bytes behind it, and without this the path itself went on the wire as the value.
const FILE_ARG_PREFIX = '@';

// `@file://x` sends the bytes as text and `@data://x` sends them base64-encoded; a bare `@x` lets the
// file decide, which is what a caller who has not thought about encoding means.
const FILE_ARG_TEXT_SCHEME = 'file://';
const FILE_ARG_DATA_SCHEME = 'data://';

// `\@value` is how a value that genuinely begins with `@` (an npm scope, a handle) is spelled.
const ESCAPED_FILE_ARG_PREFIX = '\\@';

// Where a scalar value came from, which is what decides how far it is decoded:
//   - "literal": typed on the command line. A structured kind parses it, and a `@` inside the result
//     names a file the same way the flag itself would.
//   - "file": read out of a file the value named. A structured kind still parses it (that is the
//     point of `--metadata @meta.json`), but a `@` inside the file is data rather than a second file
//     argument: whoever wrote the file is not necessarily whoever typed the command.
//   - "escaped": a literal whose leading `@` was escaped as `\@`. Escaping declares the value to
//     be text, so it is never parsed: `@remote` is a YAML reserved character and throws.
//   - "encoded": base64 of bytes that are not text. It is the value; nothing parses or expands it.
type FlagValueOrigin = 'literal' | 'file' | 'encoded' | 'escaped';

type FlagValue = { readonly text: string; readonly origin: FlagValueOrigin };

// The part after `@`, or `undefined` when the value is not a file argument at all.
const fileArgRest = (value: string): string | undefined =>
  value.startsWith(FILE_ARG_PREFIX) ? value.slice(FILE_ARG_PREFIX.length) : undefined;

// Drops the escape from `\@literal`, which is the only thing a leading backslash means here.
const unescapeFileArg = (value: string): string =>
  value.startsWith(ESCAPED_FILE_ARG_PREFIX) ? value.slice(1) : value;

// Resolves one scalar value: a file argument becomes the file's contents, `\@` becomes a literal `@`,
// and anything else is passed through untouched. `handleFallback: false` keeps a missing bare `@name`
// an error (see `readBareFileArg`), which is what a credential needs. `regularOnly` refuses anything
// but a regular file (see `readFileArg`).
const flagValue = (value: string, label: string, handleFallback = true, regularOnly = false): FlagValue => {
  const rest = fileArgRest(value);
  if (rest === undefined) {
    const unescaped = unescapeFileArg(value);
    return { text: unescaped, origin: unescaped === value ? 'literal' : 'escaped' };
  }
  if (rest.startsWith(FILE_ARG_TEXT_SCHEME)) {
    return {
      text: readFileArg(rest.slice(FILE_ARG_TEXT_SCHEME.length), label, true, regularOnly).toString('utf8'),
      origin: 'file',
    };
  }
  if (rest.startsWith(FILE_ARG_DATA_SCHEME)) {
    return {
      text: readFileArg(rest.slice(FILE_ARG_DATA_SCHEME.length), label, true, regularOnly).toString('base64'),
      origin: 'encoded',
    };
  }
  const bytes = handleFallback
    ? readBareFileArg(rest, label, regularOnly)
    : readFileArg(rest, label, false, regularOnly);
  // No such file, and the name reads as a handle: the value goes on as the text that was typed. See
  // `readBareFileArg`. Its origin is "escaped" because, like `\@handle`, it is text and is never parsed.
  if (bytes === undefined) return { text: value, origin: 'escaped' };
  // Bytes that are not text cannot travel as a JSON string, so they are base64-encoded. A caller who
  // wants one encoding regardless of what the file holds spells it with `@file://` or `@data://`.
  return looksBinary(bytes)
    ? { text: bytes.toString('base64'), origin: 'encoded' }
    : { text: bytes.toString('utf8'), origin: 'file' };
};

// A `file://` or `data://` value is a URL and is percent-decoded as one; a bare `@path` is not a URL
// and is opened exactly as typed, or a file genuinely named `100%20pct.txt` would be looked up as
// `100 pct.txt`.
//
// `regularOnly` is for input the caller may not have written (piped data): a FIFO blocks until a
// writer comes and a device such as `/dev/zero` never ends, so only a regular file is read.
const readFileArg = (source: string, label: string, url: boolean, regularOnly = false): Buffer => {
  const path = url ? fileUrlToPath(source) : source;
  if (STDIN_FILE_ARG_PATHS.has(path)) return readStdinFileArg(label);
  try {
    if (regularOnly) assertRegularFile(path);
    return readFileSync(path);
  } catch (error) {
    // The system error rides along as the cause, so a caller can tell a missing file from any other
    // failure without parsing the message (see `readBareFileArg`).
    throw new Error(fileArgFailure(label, path, error), { cause: error });
  }
};

/**
 * Throws unless `path` is a regular file, following symlinks. A missing path throws the system error
 * itself, so `readBareFileArg` still sees its ENOENT.
 */
const assertRegularFile = (path: string): void => {
  if (!statSync(path).isFile()) throw new Error('not a regular file');
};

// Kept out of the help, README and man page on purpose: commands written for other CLIs send a bare
// `@word` as text when no file of that name exists (`--query @username`), and failing those with
// ENOENT breaks them for no gain. The fallback is narrow so it cannot hide a mistyped path: only a
// bare `@` (`@file://` and `@data://` ask for a file outright and keep the error), only a file that
// does not exist (a permission error is still reported), and only a name with no `.`, `/` or `\`,
// which a handle never has and nearly every path does (the backslash is Windows' separator). `\@`
// stays the documented way to send a literal `@`. `undefined` means "send the value as typed".
const readBareFileArg = (source: string, label: string, regularOnly = false): Buffer | undefined => {
  try {
    return readFileArg(source, label, false, regularOnly);
  } catch (error) {
    const cause = error instanceof Error ? (error.cause as { code?: unknown } | undefined) : undefined;
    if (cause?.code === 'ENOENT' && source !== '' && !/[./\\]/u.test(source)) return undefined;
    throw error;
  }
};

// Kept out of the help, README and man page on purpose, like the `@handle` fallback: `@-` (and so
// `@file://-` and `@data://-`) reads standard input, as curl and other CLIs do, and so do the
// device paths scripts reach for. Those are matched by name rather than opened, because
// `/dev/stdin` names nothing on Windows and opening it elsewhere would bypass the bookkeeping below.
// A name is matched after `file://` decoding, so `@file:///dev/stdin` is standard input as well.
const STDIN_FILE_ARG_PATHS: ReadonlySet<string> = new Set(['-', '/dev/stdin', '/dev/fd/0']);

// The file argument that read standard input in this process, if one did. Stdin can be read once, so
// a second reader would silently get nothing: `--a @- --b @-` would send an empty `--b`. A second
// file argument is refused; the piped-input readers, which run after every command flag is resolved,
// skip it (a client option, resolved later, reserves stdin first: see `stdinReservedBy`).
let stdinReader: string | undefined;

// A client option that will read standard input once the client is built. Client options are
// resolved after `callArguments`, whose piped-input readers would otherwise drain stdin first and
// leave the option nothing: `printf "$KEY" | widget list --api-key @-` would parse the key as
// params, or send it as an upload body. Those readers treat a reservation as a read already made.
let stdinReservedBy: string | undefined;

// What the file argument in `stdinReader` read. A client option is resolved each time a client is
// built (extension code calling `ctx.client()` from a hook, then the command itself), so the reserving
// client option reading standard input again is handed these bytes rather than refused.
let stdinReaderBytes: Buffer | undefined;

/** Reserves standard input for the first client option whose value is a stdin file argument. */
const reserveStdinForClientOptions = (
  options: GlobalOptions,
  command: Command,
  clientOptions: readonly CliClientOptionDefinition[],
): void => {
  // Called by the action and again by each client build; the first answer stands.
  if (stdinReservedBy !== undefined) return;
  const rootOptions = options as unknown as Record<string, unknown>;
  const commandOptions = command.opts<Record<string, unknown>>();
  for (const option of clientOptions) {
    // The same precedence `sdkClientOptions` uses: the spelling after the command path wins.
    const value = commandOptions[option.optionKey] ?? rootOptions[option.optionKey];
    if (typeof value === 'string' && namesStdin(value)) {
      stdinReservedBy = '--' + option.name;
      return;
    }
  }
};

/** Whether a value is a file argument for standard input: `@-`, `@file://-`, `@data:///dev/stdin`, and so on. */
const namesStdin = (value: string): boolean => {
  const rest = fileArgRest(value);
  if (rest === undefined) return false;
  if (rest.startsWith(FILE_ARG_TEXT_SCHEME))
    return STDIN_FILE_ARG_PATHS.has(fileUrlToPath(rest.slice(FILE_ARG_TEXT_SCHEME.length)));
  if (rest.startsWith(FILE_ARG_DATA_SCHEME))
    return STDIN_FILE_ARG_PATHS.has(fileUrlToPath(rest.slice(FILE_ARG_DATA_SCHEME.length)));
  return STDIN_FILE_ARG_PATHS.has(rest);
};

/** Whoever has read, or will read, standard input through a file argument; the pipe readers skip it. */
const stdinFileArgReader = (): string | undefined => stdinReader ?? stdinReservedBy;

// The bytes of standard input for a `@-` file argument, read to the end. The flag value is resolved
// synchronously, so the descriptor is read directly rather than through the `process.stdin` stream.
const readStdinFileArg = (label: string): Buffer => {
  if (stdinReader === label && label === stdinReservedBy && stdinReaderBytes !== undefined)
    return stdinReaderBytes;
  // `readableEnded` covers a stream some other reader already drained, so nothing is left to read.
  const reader = stdinReader ?? (processStdin.readableEnded ? 'an earlier read' : undefined);
  if (reader !== undefined) {
    throw new FlagValueError(
      label + ': standard input was already read by ' + reader + ', and it can be read only once',
    );
  }
  stdinReader = label;
  try {
    stdinReaderBytes = readStdinSync();
    return stdinReaderBytes;
  } catch (error) {
    throw new Error(fileArgFailure(label, 'standard input', error), { cause: error });
  }
};

// Lets a synchronous read wait without spinning: `Atomics.wait` blocks the thread for the timeout.
const STDIN_WAIT = new Int32Array(new SharedArrayBuffer(4));

// Reads descriptor 0 until end of input. Node puts a pipe into non-blocking mode once
// `process.stdin` exists, so a producer that has not written yet answers EAGAIN rather than
// blocking; that is waited out briefly and retried, so a slow producer is read in full instead of
// failing or being cut short. Windows reports the end of a pipe as EOF rather than a zero-byte read.
const readStdinSync = (): Buffer => {
  const chunks: Buffer[] = [];
  const chunk = Buffer.alloc(64 * 1024);
  for (;;) {
    let read: number;
    try {
      read = readSync(0, chunk, 0, chunk.length, null);
    } catch (error) {
      const code = (error as { code?: unknown }).code;
      if (code === 'EAGAIN') {
        Atomics.wait(STDIN_WAIT, 0, 0, 10);
        continue;
      }
      if (code === 'EOF') break;
      throw error;
    }
    if (read === 0) break;
    chunks.push(Buffer.from(chunk.subarray(0, read)));
  }
  return Buffer.concat(chunks);
};

// A missing file names the flag, the path, and the escape, because the likeliest reason `@abe` names
// nothing on disk is that it was meant as a literal value.
const fileArgFailure = (label: string, path: string, error: unknown): string =>
  label +
  ': could not read ' +
  path +
  ' (' +
  (error instanceof Error ? error.message : String(error)) +
  '). Write \\@ to send a literal value beginning with @.';

// Bytes are text when they round-trip through UTF-8. A NUL byte is checked separately because it is
// legal UTF-8, so it round-trips, yet no text field is meant to carry one.
const looksBinary = (bytes: Buffer): boolean =>
  bytes.includes(0) || !Buffer.from(bytes.toString('utf8'), 'utf8').equals(bytes);

// `file://./x` and `file:///abs/x` are both spelled by hand often enough to accept: the first is not
// a legal file URL, so `new URL()` is not used and the remainder is treated as a path. The slash
// before a drive letter (`file:///C:/x`) is the Windows spelling of an absolute path and is dropped,
// since `/C:/x` names nothing.
const fileUrlToPath = (rest: string): string => {
  const decoded = decodeFileUrl(rest);
  return /^\/[A-Za-z]:/u.test(decoded) ? decoded.slice(1) : decoded;
};

// Percent-decoding applies only when the value decodes cleanly. A literal `%` in a file name is
// likelier than a hand-encoded one, and letting `decodeURIComponent` throw would surface a bare
// "URI error" naming neither the flag nor the path.
const decodeFileUrl = (rest: string): string => {
  try {
    return decodeURIComponent(rest);
  } catch {
    return rest;
  }
};

// The path a file-kinded flag names, with or without the `@`. An upload value is a path by
// definition, so the prefix is optional there and both spellings open the same file.
const uploadPath = (value: string): string => {
  const rest = fileArgRest(value);
  if (rest === undefined) return unescapeFileArg(value);
  if (rest.startsWith(FILE_ARG_TEXT_SCHEME)) return fileUrlToPath(rest.slice(FILE_ARG_TEXT_SCHEME.length));
  if (rest.startsWith(FILE_ARG_DATA_SCHEME)) return fileUrlToPath(rest.slice(FILE_ARG_DATA_SCHEME.length));
  return rest;
};

// `createReadStream` defers a missing file to an asynchronous `error` event, which surfaces as an
// unhandled rejection rather than a usage error, so the path is checked before the stream is opened.
// `regularOnly` holds a piped value to regular files, as `readFileArg` does.
const uploadStream = (value: string, label: string, regularOnly = false): unknown => {
  const path = uploadPath(value);
  try {
    accessSync(path, fsConstants.R_OK);
    if (regularOnly) assertRegularFile(path);
  } catch (error) {
    throw new Error(fileArgFailure(label, path, error));
  }
  return createReadStream(path);
};

// `@` works inside a JSON or YAML blob too (`--metadata '{"notes": "@notes.txt"}'`), so a nested
// field names a file the same way a flag does. A blob typed on the command line is walked, and so is
// piped input (`expandPipedFileArgs`); see `FlagValueOrigin` for why a blob read out of a file is not.
// `regularOnly` is set for piped input; see `readFileArg`.
const expandFileArgs = (value: unknown, label: string, regularOnly = false): unknown => {
  if (typeof value === 'string') return flagValue(value, label, true, regularOnly).text;
  if (Array.isArray(value)) return value.map((item) => expandFileArgs(item, label, regularOnly));
  if (isPlainObject(value)) {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, expandFileArgs(item, label, regularOnly)]),
    );
  }
  return value;
};

// `itemKind` types one occurrence of a repeatable array flag; a definition without one (an injected
// field with no item schema) falls back to parsing each occurrence as structured text. `label` names
// the flag a file-argument failure came from, since a path names no flag on its own.
// A failing client option cannot name the path it tried to open when the option carries a
// credential: the likeliest reason `@sk-live-...` names no file is that it *is* the key, and the
// message reaches stderr and every CI log capturing it.
const clientOptionValue = (value: string, option: CliClientOptionDefinition): unknown => {
  try {
    return flagValue(value, '--' + option.name, !option.auth).text;
  } catch (error) {
    if (!option.auth || error instanceof FlagValueError) throw error;
    throw new Error(
      '--' +
        option.name +
        ': could not read the file it names. Write \\@ to send a literal value beginning with @.',
    );
  }
};

// A flag value that does not read as its flag's kind. Reported as a usage error (exit 2) before any
// request is built: the command never ran, and running it again unchanged cannot help.
class FlagValueError extends Error {}

// `strconv.ParseBool`'s spellings, so a value written for a Go-built CLI of the same API reads the
// same here. Looked up as an own property only, so `--flag=constructor` is refused, not inherited.
const BOOLEAN_VALUES: Readonly<Record<string, boolean>> = {
  '1': true,
  t: true,
  T: true,
  TRUE: true,
  true: true,
  True: true,
  '0': false,
  f: false,
  F: false,
  FALSE: false,
  false: false,
  False: false,
};

// Cuts text an error repeats to `glyphs` whole glyphs (never half a surrogate pair), marking the cut.
// A rejected value is user input and may be a whole pasted file.
const cutGlyphs = (text: string, glyphs: number): string => {
  const all = Array.from(text);
  return all.length > glyphs ? all.slice(0, glyphs).join('') + '…' : text;
};

// Quotes a rejected value for an error message: cut by glyph, then JSON-escaped, with DEL and C1
// escaped as well (`JSON.stringify` leaves them raw, and U+009B is a one-byte CSI), so a control
// sequence in the value is shown rather than acted on by the terminal.
const echoValue = (value: string): string => {
  const cut = cutGlyphs(value, 60);
  return JSON.stringify(cut).replace(
    /[\u007F-\u009F]/gu,
    (char) => '\\u' + char.charCodeAt(0).toString(16).padStart(4, '0'),
  );
};

// The first line of the JSON/YAML parser's own message, so a broken file still says where it is
// broken (the YAML parser names a line and column). The message quotes the value back, so it is
// cut and has its control characters replaced, like the value itself.
const parserDetail = (error: unknown): string => {
  const line = (error instanceof Error ? error.message : String(error)).split('\n')[0]?.trim() ?? '';
  if (line === '') return '';
  const cut = cutGlyphs(line, 120);
  // biome-ignore lint/suspicious/noControlCharactersInRegex: replacing control characters is the point.
  return ' (' + cut.replace(/[\u0000-\u001F\u007F-\u009F]/gu, '\uFFFD') + ')';
};

/** The usage error for a value of the wrong kind, naming the flag and what it takes. */
const invalidFlagValue = (label: string, value: string, expected: string): FlagValueError =>
  new FlagValueError('invalid value ' + echoValue(value) + ' for ' + label + ': expected ' + expected);

/** Reads a boolean the way `strconv.ParseBool` does; anything else is a usage error. */
const booleanValue = (text: string, label: string, raw: string): boolean => {
  if (Object.hasOwn(BOOLEAN_VALUES, text)) return BOOLEAN_VALUES[text] as boolean;
  throw invalidFlagValue(label, raw, 'true or false (also 1/0, t/f)');
};

// `Number` reads "" and whitespace as 0 and "abc" as NaN, and either reached the wire as a value.
// An integer must also be safe: `1.5` is not one, and `1e400` is Infinity rather than a number.
const numberValue = (text: string, kind: 'number' | 'integer', label: string, raw: string): number => {
  const parsed = text.trim() === '' ? Number.NaN : Number(text);
  if (kind === 'integer' ? Number.isSafeInteger(parsed) : Number.isFinite(parsed)) return parsed;
  if (kind === 'number') throw invalidFlagValue(label, raw, 'a finite number');
  throw invalidFlagValue(
    label,
    raw,
    Number.isInteger(parsed) ? 'an integer between -9007199254740991 and 9007199254740991' : 'an integer',
  );
};

/**
 * How one flag value is read beyond its kind.
 *
 * `nullable`: the flag's schema admits null (see `CliFlagDefinition.nullable`). `shape` says where the
 * value sits, which decides the object or list shape it is held to:
 *
 * - `objectList`: one occurrence of an object-array flag, which may carry one object or a list of them.
 * - `wholeList`: a top-level flag's whole value. Every generated list flag, nullable or not, is
 *   repeatable and arrives here as a list of occurrences; a scalar reaching a list-kinded one any other
 *   way is still sent as written, the comma form the query serializer gives a real list.
 * - `positional`: a path argument. It is held to no object or list shape, because the scalar is what
 *   its path serializer sends (`a,b` for a list, `R,100,G,200` for an object, in the simple style).
 *   Numbers and booleans are still checked.
 * - absent: a dotted leaf, or one occurrence of a list of lists, held to its kind's shape.
 */
type CoerceOptions = {
  readonly nullable?: boolean | undefined;
  readonly shape?: 'objectList' | 'wholeList' | 'positional';
  // Set by `checkTypedValues`: check the value, but read no file a structured value names inside it.
  readonly checkOnly?: boolean;
};

/**
 * Reads every value typed on the command line into its kind, throwing `FlagValueError` for one that
 * does not fit, and discards the result. A value naming a file (`@path`) is left to `callArguments`,
 * as are uploads and signing keys, and so is a file a JSON or YAML value names inside it (`checkOnly`):
 * reading one here would open a file before the confirmation, and read a pipe the real read needs.
 */
const checkTypedValues = (
  definition: CliCommandDefinition,
  options: Record<string, unknown>,
  positionalValues: readonly unknown[],
  occurrences: readonly FlagOccurrence[],
): void => {
  /** A value typed on the command line: a string, or a list of them, none naming a file with `@`. Any
   * other value (one `@` item, or a value from a hook that is not a string) waits for `callArguments`. */
  const typed = (value: unknown): boolean =>
    typeof value === 'string'
      ? !value.startsWith('@')
      : Array.isArray(value) && value.every((item) => typeof item === 'string' && !item.startsWith('@'));
  definition.positional.forEach((param, index) => {
    // The positional or its `--<name>` spelling, read as `callArguments` reads it.
    const value =
      positionalValues[index] ??
      (param.flagName === undefined || !hasInput(options, param.optionKey)
        ? undefined
        : options[param.optionKey]);
    if (param.valueKind !== 'file' && typed(value))
      coerceValue(value, param.valueKind, undefined, param.name, { ...POSITIONAL_VALUE, checkOnly: true });
  });
  for (const flag of definition.flags) {
    if (flag.valueKind === 'file' || flag.itemKind === 'file') continue;
    const value = hasInput(options, flag.optionKey) ? options[flag.optionKey] : undefined;
    if (typed(value))
      coerceValue(value, flag.valueKind, flag.itemKind, '--' + flag.name, {
        ...flagCoerceOptions(flag),
        checkOnly: true,
      });
  }
  // An item flag is not repeatable, so the option bag holds only its last value; each occurrence
  // `objectArrayValue` replays is typed input too, and is checked here with the rest.
  for (const occurrence of occurrences) {
    const flag = definition.flags.find(
      (candidate) => candidate.arrayItem && candidate.optionKey === occurrence.optionKey,
    );
    if (!flag || flag.valueKind === 'file' || flag.itemKind === 'file' || !typed(occurrence.value)) continue;
    coerceValue(occurrence.value, flag.valueKind, flag.itemKind, '--' + flag.name, {
      ...flagCoerceOptions(flag),
      checkOnly: true,
    });
  }
};

/** How a positional path argument is read: see `CoerceOptions`. */
const POSITIONAL_VALUE: CoerceOptions = { shape: 'positional' };

/** How a flag is read: a dotted leaf by its kind, a top-level flag as its whole value. */
const flagCoerceOptions = (flag: CliFlagDefinition): CoerceOptions =>
  flag.objectPath ? { nullable: flag.nullable } : { nullable: flag.nullable, shape: 'wholeList' };

// What a structured kind must parse to, so a bare word for an object flag or a scalar for a list
// leaf is refused rather than sent as a string the server then rejects (or, worse, wrapped into a
// one-item list nobody asked for). See `CoerceOptions` for `shape`.
const structuredShape = (
  kind: CliValueKind,
  shape: CoerceOptions['shape'],
): { readonly expected: string; readonly test: (value: unknown) => boolean } | undefined => {
  if (shape === 'positional') return undefined;
  // A list, or one repeated occurrence, may be a `null` beside the objects: whether an item may be
  // null is the item schema's call, which the flag does not carry, and the server judges it either way.
  if (shape === 'objectList')
    return {
      expected: 'a JSON or YAML object, or a list of objects',
      test: (value) =>
        value === null ||
        isPlainObject(value) ||
        (Array.isArray(value) && value.every((item) => item === null || isPlainObject(item))),
    };
  if (kind === 'object') return { expected: 'a JSON or YAML object', test: isPlainObject };
  if (kind === 'array' && shape !== 'wholeList')
    return { expected: 'a JSON or YAML list', test: Array.isArray };
  return undefined;
};

/** The item kinds a whole list given to one occurrence of a nullable list flag may be split into. */
const SPLIT_LIST_ITEM_KINDS: ReadonlySet<CliValueKind> = new Set(['string', 'number', 'integer', 'boolean']);

/**
 * Splits one occurrence of a nullable list flag that holds a whole JSON or YAML list (`--tag '[a, b]'`)
 * into items, each then read like an occurrence of its own. Such a flag stands for a free-form value
 * that may be null, and a list is its natural spelling; repeated occurrences still add items, and a
 * bare word stays one item. Only a value that opens with `[` and parses as a list of scalars is split,
 * so a lone item that merely contains a comma or bracket is sent as typed, and a list of lists or
 * objects stays one literal item for the item type to judge.
 *
 * The list is read with YAML's failsafe schema, which resolves no scalar: every item keeps the text it
 * was written with, so `[01234]` sends `01234`, `[1.0]` is `1.0` and a long number keeps its digits,
 * and the item type then checks that text as it would a typed word (`[1.5]` is no integer). A JSON
 * list reads the same way, since JSON flow syntax is YAML flow syntax. Lists of lists and of free-form
 * values are never split: each of their occurrences is one item that may itself be a list.
 */
const nullableListOccurrence = (value: unknown, itemKind: CliValueKind): string[] | undefined => {
  if (!SPLIT_LIST_ITEM_KINDS.has(itemKind) || typeof value !== 'string' || !value.trimStart().startsWith('['))
    return undefined;
  let parsed: unknown;
  try {
    parsed = parseYaml(value, { schema: 'failsafe' });
  } catch {
    return undefined;
  }
  if (!Array.isArray(parsed) || !parsed.every((item) => typeof item === 'string')) return undefined;
  return parsed;
};

/**
 * Decodes one flag value into its kind, and refuses one that does not read as that kind, before
 * anything is sent. File contents are not treated as further file-read instructions.
 *
 * A bare `null` on a `nullable` flag sends JSON `null` in a body and an empty value (`name=`) in a
 * query. Anywhere else `null` is text, or refused by a kind that cannot hold it.
 */
const coerceValue = (
  value: unknown,
  kind: CliValueKind,
  itemKind?: CliValueKind,
  label = 'value',
  { nullable = false, shape, checkOnly = false }: CoerceOptions = {},
): unknown => {
  if (Array.isArray(value)) {
    // A lone `null` names the nullable array itself; repeated values remain array items.
    if (nullable && value.length === 1 && value[0] === 'null') return null;
    const elementKind = kind === 'array' ? (itemKind ?? 'unknown') : kind;
    const objects = kind === 'array' && itemKind === 'object';
    /**
     * One occurrence as the items it stands for: a whole list split by `nullableListOccurrence`, or
     * the occurrence itself. Under `checkOnly`, a split item naming a file is left for `callArguments`,
     * as a typed `@` occurrence is (see `checkTypedValues`), so the check never opens it or reads the pipe.
     */
    const split = (item: unknown): unknown[] => {
      const items = nullableListOccurrence(item, elementKind);
      return items === undefined ? [item] : checkOnly ? items.filter((part) => !part.startsWith('@')) : items;
    };
    const occurrences = nullable && kind === 'array' && !objects ? value.flatMap(split) : value;
    const items = occurrences.map((item) =>
      coerceValue(item, elementKind, undefined, label, {
        checkOnly,
        ...(objects ? { shape: 'objectList' } : {}),
      }),
    );
    // One occurrence may carry a whole object array. Flatten only that schema: arrays of arrays
    // retain their item boundaries.
    return objects ? items.flat(1) : items;
  }
  if (typeof value !== 'string') return value;
  // A file field takes bytes, and a path is the only thing a command line can carry. The stream is
  // what the SDK's multipart encoder detects (it is async iterable) and it names the part from the
  // stream's `path`, so the upload keeps its file name.
  if (kind === 'file') return uploadStream(value, label);
  // Only the bare word typed on the command line: `--cursor @file` holding `null` is that text.
  if (nullable && value === 'null') return null;
  const source = flagValue(value, label);
  if (kind === 'boolean') return booleanValue(source.text, label, value);
  if (kind === 'number' || kind === 'integer') return numberValue(source.text, kind, label, value);
  if (kind === 'object' || kind === 'array' || kind === 'unknown') {
    // Base64 is the value itself, and an escaped literal was declared to be text: parsing
    // either would read it as YAML, and `@remote` is not even legal YAML. Both are the caller
    // saying "send this text", so neither is held to the flag's shape the way a typed word is.
    if (source.origin === 'encoded' || source.origin === 'escaped') return source.text;
    const expected = structuredShape(kind, shape);
    let parsed: unknown;
    try {
      parsed = parseStructuredValue(source.text);
    } catch (error) {
      throw invalidFlagValue(
        label,
        value,
        (expected?.expected ?? 'valid JSON or YAML') + parserDetail(error),
      );
    }
    // A flag whose schema admits null takes it spelled as YAML spells it (`~`, `Null`), or from a file
    // holding it, but never from an empty document: blank text or a file of only comments is a
    // mistake, and reading it as null would clear the field.
    const explicitNull = nullable && parsed === null && /^(?:null|Null|NULL|~)$/u.test(source.text.trim());
    if (expected && !expected.test(parsed) && !explicitNull)
      throw invalidFlagValue(label, value, expected.expected);
    if (checkOnly || source.origin !== 'literal') return parsed;
    return expandFileArgs(parsed, label);
  }
  return source.text;
};

// Iterator commands print one item at a time so pipes can consume long-running streams immediately.
// One streamed item, framed so consecutive items stay separable.
//
// Every other format self-frames per item: `jsonl` is one record per line, `json` wraps each in
// braces. A TOON object is several bare `key: value` lines, so two events written back to back
// would run together with nothing marking the boundary — recoverable only by guessing that a
// repeated key starts a new record, which fails the moment a field is optional. Encoding the item
// as a one-element list gives each record its own `[1]` header at column 0, keeps the count
// marker honest about what follows, and leaves every other format untouched.
const streamItemText = (value: unknown, options: OutputOptions): string => {
  if (options.format !== 'toon') return serializeOutput(value, options);
  if (options.rawOutput && typeof value === 'string')
    return processStdout.isTTY ? stripControls(value) : value;
  return serializeOutput([value], options);
};

const writeIterable = async (value: unknown, options: OutputOptions): Promise<void> => {
  if (!isAsyncIterable(value)) {
    await writeOutput(value, options);
    return;
  }
  if (options.maxItems === 0) {
    options.onLimit?.();
    return;
  }
  let written = 0;
  for await (const item of value) {
    if (options.failOnWebSocketError) throwWebSocketEventError(item);
    processStdout.write(streamItemText(transformValue(item, options.transform), options) + '\n');
    if (!countsTowardLimit(item, options)) continue;
    written += 1;
    if (options.maxItems !== undefined && options.maxItems > -1 && written >= options.maxItems) {
      options.onLimit?.();
      break;
    }
  }
};

// Paginated list commands auto-page across cursors: the SDK PagePromise iterates items across
// pages. `raw` never reaches here: it prints the first page's response as the server sent it
// (the `rawCapture.armed` branch), a single request with no auto-paging. We hand the page iterator
// to writeOutput, which already makes the right split: `jsonl` streams each item as it arrives,
// while `json`/`auto`/`pretty`/`yaml` collect the fully auto-paged items into one value (honoring
// --max-items either way). Routing through writeIterable here instead would stream items for
// every format, emitting newline-delimited objects under `--format json` (invalid as a single
// JSON document) and nothing at all for an empty result.
const writePaginated = async (result: unknown, options: OutputOptions): Promise<void> => {
  if (isAsyncIterable(result)) {
    await writeOutput(result, options);
    return;
  }
  await writeOutput(await result, options);
};

const countsTowardLimit = (item: unknown, options: OutputOptions): boolean => {
  if (!options.failOnWebSocketError) return true;
  if (!item || typeof item !== 'object') return false;
  const type = (item as { type?: unknown }).type;
  return type === 'message' || type === 'raw';
};

// WebSocket SDKs expose lifecycle events as iterator values; error events should fail CLI commands.
const handleWebSocket = async (
  socket: unknown,
  params: Record<string, unknown>,
  options: OutputOptions,
): Promise<void> => {
  const closer = () => {
    closeSocket(socket, 'interrupted');
  };
  process.once('SIGINT', closer);
  try {
    const output = writeIterable(socket, {
      ...options,
      failOnWebSocketError: true,
      onLimit: () => closeSocket(socket, 'max-items reached'),
    });
    await Promise.resolve();
    const sendValue = params.send;
    if (sendValue !== undefined) sendSocketValue(socket, sendValue);
    if (!processStdin.isTTY) {
      const stdin = await readStdinValue();
      if (stdin && Object.keys(stdin).length > 0) sendSocketValue(socket, stdin.body ?? stdin);
    }
    await output;
  } finally {
    process.off('SIGINT', closer);
  }
};

const closeSocket = (socket: unknown, reason: string): void => {
  const close = (socket as { close?: (options?: unknown) => void }).close;
  if (typeof close === 'function') close.call(socket, { code: 1000, reason });
};

const sendSocketValue = (socket: unknown, value: unknown): void => {
  const send = (socket as { send?: (message: unknown) => void }).send;
  if (typeof send !== 'function') throw new Error('Generated CLI could not send on SDK WebSocket client');
  if (Array.isArray(value)) {
    for (const item of value) send.call(socket, item);
    return;
  }
  send.call(socket, value);
};

/** A page's response envelope (`page.body`), the one response a raw page prints. */
const pageEnvelope = (page: unknown): unknown =>
  (page && typeof page === 'object' && 'body' in page ? (page as { body?: unknown }).body : undefined) ??
  page;

/**
 * Keeps a copy of the response the embedded SDK receives for `--format raw`, through the client's
 * `fetch` option. The SDK reads and parses the original as always; the copy is what gets printed.
 * Only a successful response is kept, so a redirect or a retried failure never stands in for the
 * answer, and an unarmed capture leaves the options untouched.
 */
const rawResponseCapture = (armed: boolean) => {
  let captured: Response | undefined;
  let contentType: string | undefined;
  /** Cancels a copy that will not be read: a tee closes its source only once both halves are done. */
  const discard = (): void => {
    const body = captured?.body as { cancel?: () => Promise<void> } | null | undefined;
    body?.cancel?.().catch(() => undefined);
    captured = undefined;
  };
  return {
    armed,
    /** `options` with its `fetch` wrapped to keep the copy, or unchanged when the capture is not armed. */
    clientOptions: (options: Record<string, unknown>): Record<string, unknown> => {
      if (!armed) return options;
      const inner = typeof options.fetch === 'function' ? (options.fetch as typeof fetch) : undefined;
      /**
       * Fetches as `inner` (or the global `fetch`) would, keeping a copy of a successful answer. The
       * previous copy is cancelled first: a newer response (after a redirect) is the answer now.
       */
      const capturing = async (
        input: Parameters<typeof fetch>[0],
        init?: Parameters<typeof fetch>[1],
      ): Promise<Response> => {
        const response = await (inner ? inner(input, init) : fetch(input, init));
        discard();
        const body = response.body as { getReader?: unknown } | null;
        captured =
          response.ok && (body === null || typeof body.getReader === 'function')
            ? response.clone()
            : undefined;
        contentType = response.ok ? (response.headers.get('content-type') ?? '') : undefined;
        return response;
      };
      return { ...options, fetch: capturing };
    },
    response: (): Response | undefined => captured,
    contentType: (): string | undefined => contentType,
    discard,
  };
};

/**
 * `--format raw`: the response body exactly as the server sent it, so number spellings, large
 * integers and key order survive, and a script reading it sees the API's own bytes. A `--transform`
 * selects from `value`, the result the SDK parsed (as under every other format), and prints it as
 * compact JSON; a string from a JSON body (`contentType`) keeps its quotes unless `-r` is given, as it
 * would in the bytes. Without a copied response (a Node-stream body is not copied) `value`, the parsed
 * and possibly unwrapped result, prints the same way with a trailing newline: the server's bytes are
 * gone by then, so that is the closest output left.
 */
const writeRawResponse = async (
  response: Response | undefined,
  contentType: string | undefined,
  value: unknown,
  options: OutputOptions,
): Promise<void> => {
  if (options.transform || response === undefined) {
    const selected = options.transform ? transformValue(value, options.transform) : value;
    const json = /[/+]json\b/iu.test(contentType ?? '');
    const quoted = typeof selected === 'string' && !options.rawOutput && json;
    const printed = quoted ? JSON.stringify(selected) : serializeOutput(selected, options);
    processStdout.write((quoted && processStdout.isTTY ? escapeControls(printed) : printed) + '\n');
    return;
  }
  if (!processStdout.isTTY) {
    processStdout.write(new Uint8Array(await response.arrayBuffer()));
    return;
  }
  const text = await response.text();
  if (text !== '') processStdout.write(stripControls(text) + (text.endsWith('\n') ? '' : '\n'));
};

const writeOutput = async (value: unknown, options: OutputOptions): Promise<void> => {
  if (isAsyncIterable(value)) {
    if (options.format === 'jsonl') {
      await writeIterable(value, options);
      return;
    }
    await writeOutput(await collectIterable(value, options.maxItems), options);
    return;
  }
  processStdout.write(serializeOutput(transformValue(value, options.transform), options) + '\n');
};

const collectIterable = async (value: AsyncIterable<unknown>, maxItems?: number): Promise<unknown[]> => {
  const items: unknown[] = [];
  for await (const item of value) {
    if (maxItems === 0) break;
    items.push(item);
    if (maxItems !== undefined && maxItems > -1 && items.length >= maxItems) break;
  }
  return items;
};

// `auto` renders like `json` (2-space pretty-printed): `pretty` is reserved for the distinct
// human-readable view (a table for a list of objects, a card for anything else), matching common
// CLI defaults.
const serializeOutput = (value: unknown, options: OutputOptions): string => {
  const normalized = options.format === 'auto' ? 'json' : options.format;
  const tty = Boolean(processStdout.isTTY);
  if (options.rawOutput && typeof value === 'string') return tty ? stripControls(value) : value;
  const safeValue = value === undefined ? null : value;
  if (normalized === 'raw' && typeof safeValue === 'string')
    return tty ? stripControls(safeValue) : safeValue;
  if (normalized === 'pretty') return prettyTable(safeValue, options) ?? prettyCard(safeValue, options);
  const text = serializeData(safeValue, normalized);
  return tty ? escapeControls(text) : text;
};

/** The machine-readable formats, which a pipe receives byte for byte. */
const serializeData = (value: unknown, format: OutputFormat): string => {
  if (format === 'raw' || format === 'jsonl') return JSON.stringify(value);
  if (format === 'yaml') return stringifyYaml(JSON.parse(JSON.stringify(value))).trimEnd();
  // TOON keeps the JSON data model but drops repeated syntax, so a list response costs an agent
  // markedly fewer context tokens than the same data as JSON.
  if (format === 'toon') return encodeToon(JSON.parse(JSON.stringify(value)));
  return JSON.stringify(value, null, 2);
};

// Server-supplied text reaching a terminal can carry commands: ESC and U+009B (a one-character
// CSI) start sequences that recolour, move the cursor, retitle the window or overwrite earlier
// output. `JSON.stringify` escapes C0 but passes C1 and DEL through, and YAML quotes but keeps
// them, so text bound for a terminal is cleaned here. Tab, newline and a CRLF line ending are
// layout, not commands; a lone CR is not, since it returns the cursor to overwrite the line.
// A pipe or file still gets the exact bytes, which is what a script reading the output needs; only
// the `pretty` card and table, laid out for a person, are cleaned wherever they go.
// biome-ignore lint/suspicious/noControlCharactersInRegex: matching them is the point.
const TERMINAL_CONTROLS = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]|\r(?!\n)/gu;

/** Replaces every terminal control character in free text, for output a person reads. */
const stripControls = (text: string): string => text.replace(TERMINAL_CONTROLS, '\ufffd');

/**
 * Writes every control character a serializer left raw as a `\uXXXX` escape. In JSON and YAML
 * they can only sit inside quoted strings, where that escape is valid syntax for the same text.
 */
const escapeControls = (text: string): string =>
  text.replace(TERMINAL_CONTROLS, (char) => '\\u' + char.charCodeAt(0).toString(16).padStart(4, '0'));

/** Keeps nesting indentation distinct from leading spaces supplied by the response. */
type CardLine = { indent: string; content: string };

/** One drawn card row with the cells it takes, so the frame is padded without measuring it again. */
type CardRow = { text: string; width: number };

/** A key/value card that wraps to the terminal without cutting values or splitting glyphs. */
const prettyCard = (value: unknown, options: OutputOptions): string => {
  const limit = prettyWidthLimit();
  // Four cells belong to the frame; leave at least two for a wide glyph, or omit the frame.
  const framed = limit >= 6;
  const rows = prettyLines(value, '').flatMap((line) => wrapCardLine(line, framed ? limit - 4 : limit));
  const width = rows.reduce((max, row) => Math.max(max, row.width), 0);
  const body = rows.length > 0 ? rows : [{ text: '', width: 0 }];
  const title = options.title
    ? wrapCardLine({ indent: '  ', content: cardText(options.title) }, limit).map((row) => row.text)
    : [];
  if (!framed) return [...title, ...body.map((row) => row.text)].join('\n');
  return [
    ...title,
    '\u256d' + '\u2500'.repeat(width + 2) + '\u256e',
    ...body.map((row) => '\u2502 ' + row.text + ' '.repeat(width - row.width) + ' \u2502'),
    '\u2570' + '\u2500'.repeat(width + 2) + '\u256f',
  ].join('\n');
};

/**
 * Wraps one card line to `width` cells. Continuation rows sit two cells deeper than the line they
 * continue, so a wrapped value cannot read as a sibling key; both indents are capped to leave two
 * cells for content, and only structural indentation is reduced, never spaces from the response.
 */
const wrapCardLine = ({ indent, content }: CardLine, width: number): CardRow[] => {
  const parts = glyphs(content);
  // The indent is spaces only, so its length is its width.
  const natural = indent.length + parts.reduce((sum, glyph) => sum + glyph.width, 0);
  if (natural <= width) return [{ text: indent + content, width: natural }];
  const first = indent.slice(0, Math.max(0, width - 2));
  const continuation = (indent + '  ').slice(0, Math.max(0, width - 2));
  const rows: CardRow[] = [];
  let line = first;
  let used = first.length;
  for (const glyph of parts) {
    // A one-cell terminal cannot draw a two-cell glyph at all; keep even that fallback bounded.
    const part = glyph.width > width ? { text: '\ufffd', width: 1 } : glyph;
    if (used + part.width > width) {
      rows.push({ text: line, width: used });
      line = continuation;
      used = continuation.length;
    }
    line += part.text;
    used += part.width;
  }
  rows.push({ text: line, width: used });
  return rows;
};

/** Records the formatting prefix before a response key or value can contribute its own spaces. */
const prettyLines = (value: unknown, indent: string): CardLine[] => {
  if (Array.isArray(value)) {
    return value.flatMap((item, index) => {
      const label = String(index + 1) + '.';
      if (item && typeof item === 'object')
        return [{ indent, content: label }, ...prettyLines(item, indent + '  ')];
      return [{ indent, content: label + ' ' + prettyScalar(item) }];
    });
  }
  if (value && typeof value === 'object') {
    return Object.entries(value as Record<string, unknown>).flatMap(([key, entry]) => {
      if (entry && typeof entry === 'object')
        return [{ indent, content: cardText(key) + ':' }, ...prettyLines(entry, indent + '  ')];
      return [{ indent, content: cardText(key) + ': ' + prettyScalar(entry) }];
    });
  }
  return [{ indent, content: prettyScalar(value) }];
};

// The card is laid out line by line, so a value or key keeps no control character at all: a
// newline would break the frame as surely as an escape sequence would rewrite it.
const prettyScalar = (value: unknown): string => {
  if (value === true) return 'yes';
  if (value === false) return 'no';
  if (value === null || value === undefined) return '';
  return cardText(String(value));
};

/** Text for one line of the pretty card or one table cell: every control character, tab and newline included, removed. */
const cardText = (text: string): string => stripControls(text).replace(/\r?\n|\t/gu, ' ');

/**
 * The `pretty` view of a list of objects: one table, a row per item and a column per field, so items
 * can be compared down a column where the card gives each its own block of lines. `undefined` for
 * anything else, and for a list too wide for the terminal even with every column cut to its
 * narrowest, which the caller then draws as the card.
 */
const prettyTable = (value: unknown, options: OutputOptions): string | undefined => {
  if (!Array.isArray(value) || value.length === 0 || !value.every(isTableRow)) return undefined;
  const rows = value as Record<string, unknown>[];
  // Columns follow the order fields first appear in, so a field only later items carry still gets one.
  const keys = [...new Set(rows.flatMap((row) => Object.keys(row)))];
  if (keys.length === 0) return undefined;
  const header = keys.map((key) => tableText(cardText(key)));
  const cells = rows.map((row) =>
    keys.map((key) => (Object.hasOwn(row, key) ? tableText(tableCell(row[key])) : '')),
  );
  const natural = header.map((text, index) =>
    Math.max(textWidth(text), ...cells.map((cell) => textWidth(cell[index] ?? ''))),
  );
  const widths = fitColumns(natural, prettyWidthLimit());
  if (!widths) return undefined;
  /** A horizontal border, with `middle` where it crosses each column separator. */
  const rule = (left: string, middle: string, right: string): string =>
    left + widths.map((width) => '\u2500'.repeat(width + 2)).join(middle) + right;
  /** One row of cells, each padded or cut to its column. */
  const line = (texts: readonly string[]): string =>
    '\u2502' +
    texts.map((text, index) => ' ' + fitText(text, widths[index] ?? 0) + ' ').join('\u2502') +
    '\u2502';
  return [
    ...(options.title ? ['  ' + options.title] : []),
    rule('\u256d', '\u252c', '\u256e'),
    line(header),
    rule('\u251c', '\u253c', '\u2524'),
    ...cells.map(line),
    rule('\u2570', '\u2534', '\u256f'),
  ].join('\n');
};

// Explicit direction controls (embeddings, overrides, isolates). A terminal that implements bidi
// would carry one a cell left open, or one a cut separated from its closer, across the borders and
// the later cells of its row; the card keeps each field on its own line, but a table row joins them.
// They are dropped, and `isolateCell` puts back one isolate per cell that is always closed.
const DIRECTION_CONTROLS = /[\u202a-\u202e\u2066-\u2069]/gu;

/** Table text without the direction controls the server sent, which `isolateCell` replaces. */
const tableText = (text: string): string => text.replace(DIRECTION_CONTROLS, '');

// Characters of the right-to-left scripts (Hebrew, Arabic, Syriac, Thaana, NKo and their
// presentation forms and supplementary blocks), and the right-to-left mark, which Hebrew-locale
// number formatting puts around an amount that holds no letter of its own.
const RIGHT_TO_LEFT =
  /[\u200f\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufefc\u{10800}-\u{10fff}\u{1e800}-\u{1efff}]/u;

/**
 * Wraps a cell holding right-to-left text in a first-strong isolate (U+2068 to U+2069). Without one,
 * a terminal that implements bidi reads the spaces and border between two right-to-left cells as part
 * of one right-to-left run and swaps the two cells between their columns. The isolate is
 * added after the cell is cut, so it is always closed, and it takes no cell. Other cells are left
 * as they are, so a table of left-to-right text carries no invisible characters.
 */
const isolateCell = (text: string): string => (RIGHT_TO_LEFT.test(text) ? '\u2068' + text + '\u2069' : text);

/** Whether a list item can be a table row: an object that is not itself a list. */
const isTableRow = (item: unknown): boolean =>
  item !== null && typeof item === 'object' && !Array.isArray(item);

/**
 * The text of one table cell, always a single line: a list of plain values is joined, a list of
 * objects shows its size, and an object lists its fields inline with anything nested inside it
 * summarized the same way. `--transform` draws a nested list as a table of its own.
 */
const tableCell = (value: unknown): string => {
  if (Array.isArray(value) && !value.some(isNested)) return value.map(prettyScalar).join(', ');
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    return Object.entries(value as Record<string, unknown>)
      .map(
        ([key, entry]) =>
          cardText(key) + ': ' + (isNested(entry) ? nestedSummary(entry) : prettyScalar(entry)),
      )
      .join(', ');
  }
  return isNested(value) ? nestedSummary(value) : prettyScalar(value);
};

/** Whether a value is a list or an object, which a table cell summarizes rather than spells out. */
const isNested = (value: unknown): boolean => value !== null && typeof value === 'object';

/** The short form of a nested value inside a cell: a list by its size, an object as a placeholder. */
const nestedSummary = (value: unknown): string => {
  if (!Array.isArray(value)) return '{\u2026}';
  return value.length + (value.length === 1 ? ' item' : ' items');
};

/**
 * How many cells wide pretty output may be. A pipe or file keeps every value at full width.
 */
const prettyWidthLimit = (): number =>
  processStdout.isTTY
    ? Math.max(1, Math.floor(Number(processStdout.columns) || 80))
    : Number.POSITIVE_INFINITY;

// The narrowest a column is cut to. Below this a cut value is a stub that can be neither read nor
// copied (`3f\u2026`, `cr\u2026`), and the card, which shows every value whole, serves a person better.
const MIN_COLUMN_WIDTH = 10;

/**
 * Column widths that fit `limit` terminal cells, or `undefined` when a cut column would be narrower
 * than `MIN_COLUMN_WIDTH`.
 * Every column is capped at one shared width, the largest that fits, so the widest columns give way
 * first and a narrow one keeps its full text. Each column adds two spaces of padding and a border.
 */
const fitColumns = (natural: readonly number[], limit: number): number[] | undefined => {
  /** The table width with every column capped at `cap`: the left border, then per column its text, two spaces and a border. */
  const total = (cap: number): number => natural.reduce((sum, width) => sum + Math.min(width, cap) + 3, 1);
  let high = Math.max(...natural);
  if (total(high) <= limit) return [...natural];
  let low = MIN_COLUMN_WIDTH;
  if (total(low) > limit) return undefined;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (total(middle) <= limit) low = middle;
    else high = middle - 1;
  }
  return natural.map((width) => Math.min(width, low));
};

/** `text` padded to exactly `width` cells, or cut short with an ellipsis when it is wider. */
const fitText = (text: string, width: number): string => {
  const parts = glyphs(text);
  const full = parts.reduce((sum, glyph) => sum + glyph.width, 0);
  if (full <= width) return isolateCell(text) + ' '.repeat(width - full);
  let kept = '';
  let used = 0;
  for (const glyph of parts) {
    if (used + glyph.width > width - 1) break;
    kept += glyph.text;
    used += glyph.width;
  }
  // A wide character that does not fit leaves a cell over, which padding fills.
  return isolateCell(kept + '\u2026') + ' '.repeat(width - 1 - used);
};

// A table lines up only if every cell is measured in terminal cells rather than UTF-16 units: CJK
// text and emoji take two cells, and combining marks and zero-width characters take none. The
// ranges are the East Asian Wide blocks and the emoji most API data carries (status marks such as
// U+2705 and U+274C among them). They are an approximation of a full width table: a character
// outside them that a terminal draws wide, or one of the few symbols inside the emoji blocks drawn
// one cell wide unless U+FE0F follows (U+1F5D1, U+1F6E0), shifts the borders of its own row by one.
const WIDE_CHARACTER =
  /[\u1100-\u115f\u231a\u231b\u23e9-\u23ec\u23f0\u23f3\u25fd\u25fe\u2614\u2615\u2648-\u2653\u267f\u2693\u26a1\u26aa\u26ab\u26bd\u26be\u26c4\u26c5\u26ce\u26d4\u26ea\u26f2\u26f3\u26f5\u26fa\u26fd\u2705\u270a\u270b\u2728\u274c\u274e\u2753-\u2755\u2757\u2795-\u2797\u27b0\u27bf\u2b1b\u2b1c\u2b50\u2b55\u2e80-\u303e\u3041-\u33ff\u3400-\u4dbf\u4e00-\u9fff\ua000-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe4f\uff00-\uff60\uffe0-\uffe6\u{1f004}\u{1f0cf}\u{1f18e}\u{1f191}-\u{1f19a}\u{1f200}-\u{1f2ff}\u{1f300}-\u{1f64f}\u{1f680}-\u{1f6ff}\u{1f7e0}-\u{1f7eb}\u{1f900}-\u{1f9ff}\u{1fa70}-\u{1faff}\u{20000}-\u{3fffd}]/u;
// Non-spacing and enclosing marks and invisible format characters (joiners, direction controls, the
// tag characters of a subdivision flag) take no cell. The soft hyphen is the one format character
// terminals draw, and a spacing mark (a Devanagari vowel sign) takes a cell of its own.
const ZERO_WIDTH_CHARACTER = /(?!\u00ad)[\p{Mn}\p{Me}\p{Cf}]/u;

// Characters that draw nothing of their own after a wide glyph: the skin-tone modifiers, which a
// terminal draws inside the emoji before them, and the vowel and final jamo that complete a Hangul
// syllable written as separate jamo (as macOS writes Korean file names).
const ATTACHES_TO_WIDE = /[\u1160-\u11ff\ud7b0-\ud7ff\u{1f3fb}-\u{1f3ff}]/u;

/** Two regional indicators form one country-flag glyph, taking two cells together. */
const REGIONAL_INDICATOR = /^[\u{1f1e6}-\u{1f1ff}]$/u;

/** One thing a terminal draws: a base character with the marks, joiners and selectors attached to it. */
type Glyph = { text: string; width: number };

/**
 * Splits `text` into the glyphs a terminal draws, each with the cells it takes. A combining mark or
 * zero-width character joins the glyph before it, as does the character after a zero-width joiner
 * that follows an emoji (a family or profession emoji is one glyph); in other scripts the joiner only
 * shapes its neighbours, which keep their own cells. U+FE0F asks for the emoji form of the character
 * before it, which terminals draw two cells wide even when the bare character takes one. Truncating
 * by glyph keeps an accent or a joined emoji from being split from its base. A skin-tone modifier, and
 * the jamo that complete a Hangul syllable, join a wide glyph before them without widening it.
 */
const glyphs = (text: string): Glyph[] => {
  const parts: Glyph[] = [];
  let joined = false;
  for (const char of text) {
    const last = parts[parts.length - 1];
    // Pair only a single preceding indicator, so consecutive flags stay separate glyphs.
    if (last && REGIONAL_INDICATOR.test(last.text) && REGIONAL_INDICATOR.test(char)) {
      last.text += char;
      last.width = 2;
      continue;
    }
    if (
      last &&
      (joined || ZERO_WIDTH_CHARACTER.test(char) || (last.width === 2 && ATTACHES_TO_WIDE.test(char)))
    ) {
      last.text += char;
      if (char === '\ufe0f') last.width = Math.max(last.width, 2);
      joined = char === '\u200d' && last.width === 2;
      continue;
    }
    parts.push({
      text: char,
      width: ZERO_WIDTH_CHARACTER.test(char) ? 0 : WIDE_CHARACTER.test(char) ? 2 : 1,
    });
    joined = false;
  }
  return parts;
};

/** How many terminal cells `text` takes. */
const textWidth = (text: string): number => glyphs(text).reduce((sum, glyph) => sum + glyph.width, 0);

/** What the `pretty` error format shows: the message, then the hint and the response facts. */
type ErrorText = {
  readonly message: string;
  readonly hint?: string;
  readonly status?: unknown;
  readonly requestId?: unknown;
};

/**
 * The `pretty` error format: `[ERROR] <message>`, a `Hint:` line when there is advice, and the HTTP
 * status and request id on one dim line when the error carries them — text for a person, where
 * every other format prints the structured body.
 *
 * The text is the server's and the caller's, laid out for a person like the `pretty` card, so it
 * is cleaned wherever it goes, before the CLI adds its own colour around it: a line break, tab or
 * carriage return becomes a space, so a message cannot start a line that reads as the CLI's own
 * `Hint:` or `Status:`, and every other control character is escaped, as JSON escaped it when
 * `pretty` printed the error object.
 */
const prettyErrorText = (text: ErrorText): string => {
  /** One value on one line: a line break or tab becomes a space first, then controls are escaped. */
  const clean = (value: string): string => escapeControls(value.replace(/\r\n|[\r\n\t]/gu, ' '));
  const lines = [as.red('[ERROR]') + ' ' + clean(text.message)];
  if (text.hint) lines.push('Hint: ' + clean(text.hint));
  const facts = [
    text.status === undefined || text.status === null ? '' : 'Status: ' + String(text.status),
    text.requestId === undefined || text.requestId === null || text.requestId === ''
      ? ''
      : 'Request ID: ' + String(text.requestId),
  ].filter(Boolean);
  if (facts.length > 0) lines.push(as.dim(clean(facts.join('  '))));
  return lines.join('\n') + '\n';
};

/**
 * The parts of an error body the `pretty` format shows. A `--transform-error` can leave a string or
 * any other value in place of the body; that value is the message, printed as JSON unless a string.
 */
const errorText = (body: unknown): ErrorText => {
  if (!body || typeof body !== 'object' || Array.isArray(body) || !('message' in body)) {
    return { message: typeof body === 'string' ? body : String(JSON.stringify(body ?? null)) };
  }
  const record = body as Record<string, unknown>;
  const message =
    typeof record.message === 'string' ? record.message : String(JSON.stringify(record.message ?? null));
  const hint = errorHintText(body);
  return { message, ...(hint ? { hint } : {}), status: record.status, requestId: record.requestId };
};

const writeError = async (
  error: unknown,
  options: OutputOptions,
  clientOptions: readonly CliClientOptionDefinition[],
  SDK: CreateProgramOptions['SDK'],
  environment: string | undefined,
  shown?: ErrorText,
): Promise<void> => {
  const body = transformValue(errorBody(error, clientOptions, SDK, environment), options.transform);
  // An error body is the server's text too, so a terminal gets it cleaned like any other output.
  const tty = Boolean(process.stderr.isTTY);
  if (options.rawOutput && typeof body === 'string') {
    process.stderr.write((tty ? stripControls(body) : body) + '\n');
    return;
  }
  if (options.format === 'raw') {
    // The hint is appended rather than dropped: before failures were classified, the auth hint
    // *was* the message, so printing the message alone would lose advice `raw` used to show.
    const hint = errorHintText(body);
    const message = String(errorMessage(body)) + (hint ? ' ' + hint : '');
    process.stderr.write((tty ? stripControls(message) : message) + '\n');
    return;
  }
  if (options.format === 'pretty') {
    process.stderr.write(prettyErrorText(shown && !options.transform ? shown : errorText(body)));
    return;
  }
  const safeBody = body === undefined ? null : body;
  const raw = serializeErrorBody(safeBody, options.format);
  const serialized = tty ? escapeControls(raw) : raw;
  // `auto` is the indented JSON body, coloured red when colouring is on.
  process.stderr.write((options.format === 'auto' ? as.red(serialized) : serialized) + '\n');
};

const serializeErrorBody = (body: unknown, format: OutputFormat): string => {
  if (format === 'yaml') return stringifyYaml(body).trimEnd();
  if (format === 'toon') return encodeToon(JSON.parse(JSON.stringify(body)));
  return JSON.stringify(body, null, format === 'jsonl' ? 0 : 2);
};

const errorMessage = (value: unknown): unknown =>
  value && typeof value === 'object' && 'message' in value ? (value as { message?: unknown }).message : value;

/** The `hint` on an error body, when the body is one and carries a non-empty hint. */
const errorHintText = (value: unknown): string => {
  if (!value || typeof value !== 'object') return '';
  const hint = (value as { hint?: unknown }).hint;
  return typeof hint === 'string' ? hint : '';
};

const errorBody = (
  error: unknown,
  clientOptions: readonly CliClientOptionDefinition[],
  SDK: CreateProgramOptions['SDK'],
  environment: string | undefined,
): Record<string, unknown> => {
  if (error && typeof error === 'object') {
    const record = error as Record<string, unknown>;
    const hint = errorHint(record, clientOptions, environment);
    return {
      name: record.name,
      // Stable class identifier so a caller can branch on the kind of failure without parsing prose.
      code: errorCode(record, SDK),
      // The upstream message is passed through with only URL credentials masked; advice goes in
      // `hint` beside it, so a caller logging the message never loses what the API actually said.
      message: printableValue(record.message ?? String(error)),
      status: record.status,
      requestId: record.requestID ?? record.requestId,
      ...(hint !== undefined ? { hint } : {}),
      body: printableValue(record.body ?? record.error),
    };
  }
  return { code: 'error', message: printableValue(String(error)) };
};

/**
 * A copy of `value` for printing, with the credentials in every URL held by one of its strings or
 * object keys masked (`redactUrl`, the embedded SDK's printed-URL redaction).
 *
 * Masked string by string, before the value is serialized: JSON doubles every backslash, so a
 * JSON-escaped `https:\/\/user:pass@host` inside a string would no longer read as a URL once
 * serialized. Arrays and plain objects are walked, and a value with a `toJSON` (a `URL`, a `Date`)
 * is walked as what JSON would print for it; anything else (a number, a class instance) is kept as
 * it is. Only the path being walked counts as seen, so a value that appears twice is masked both
 * times and only a real cycle prints as `[Circular]`; past a fixed depth a value prints as
 * `[Truncated]` rather than unmasked. The value handed in is never changed.
 */
export const printableValue = (value: unknown, seen: WeakSet<object> = new WeakSet(), depth = 0): unknown => {
  if (typeof value === 'string') return redactUrl(value);
  if (!value || typeof value !== 'object') return value;
  if (seen.has(value)) return '[Circular]';
  if (depth > 64) return '[Truncated]';
  const toJSON = (value as { toJSON?: unknown }).toJSON;
  if (typeof toJSON === 'function') return printableValue(toJSON.call(value), seen, depth + 1);
  const prototype = Object.getPrototypeOf(value);
  if (!Array.isArray(value) && prototype !== Object.prototype && prototype !== null) return value;
  seen.add(value);
  try {
    if (Array.isArray(value)) return value.map((item) => printableValue(item, seen, depth + 1));
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [redactUrl(key), printableValue(item, seen, depth + 1)]),
    );
  } finally {
    seen.delete(value);
  }
};

// Stable error class for the failure, derived from the HTTP status, or from the SDK error class
// for transport failures that never reached a response. Drives both the `code` field and the
// process exit status.
const errorCode = (record: Record<string, unknown>, SDK: CreateProgramOptions['SDK']): string => {
  const status = typeof record.status === 'number' ? record.status : undefined;
  if (status === 401 || status === 403) return 'auth-failed';
  if (status === 404) return 'not-found';
  if (status === 429) return 'rate-limited';
  if (status !== undefined && status >= 400 && status < 500) return 'client-error';
  if (status !== undefined && status >= 500) return 'server-error';
  if (isConnectionError(record, SDK)) return 'connection-error';
  return 'error';
};

// Identifies a transport failure — one that never reached a response, so there is no status to
// classify it by.
//
// Matched by identity against the error class the SDK exposes as a static, never by class name:
// release binaries are built with `bun build --compile --minify`, which renames classes, so
// `constructor.name` there is a mangled single letter and `.name` is the inherited "Error". The
// name check stays only as a fallback for a host object that is not an SDK error at all (an
// undici `ConnectTimeoutError` surfacing through a custom fetch, say).
// Transport failure codes Node and undici set on the error, none of which are CamelCase.
const CONNECTION_ERROR_CODE =
  /^(ECONN|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|EHOSTUNREACH|ENETUNREACH|EPIPE|UND_ERR)/u;

const isConnectionError = (record: Record<string, unknown>, SDK: CreateProgramOptions['SDK']): boolean => {
  const connectionError = (SDK as { APIConnectionError?: unknown }).APIConnectionError;
  if (typeof connectionError === 'function' && record instanceof (connectionError as new () => unknown))
    return true;
  const name = typeof record.name === 'string' ? record.name : '';
  const code = typeof record.code === 'string' ? record.code : '';
  // Class names are CamelCase (`ConnectTimeoutError`) but Node/undici transport codes are
  // SCREAMING_SNAKE_CASE (`ECONNREFUSED`, `UND_ERR_CONNECT_TIMEOUT`), so the two need different
  // tests: a substring match on the code would never fire, leaving a host that cannot be reached
  // through a custom fetch falling through to the unclassified status.
  if (name.includes('Connection') || name.includes('Timeout')) return true;
  return CONNECTION_ERROR_CODE.test(code);
};

// One exit status per error class so a caller can decide what to do next — fix credentials, back
// off, retry, give up — from the status alone.
const ERROR_EXIT_CODES: Record<string, number> = {
  error: 1,
  'auth-failed': 10,
  'not-found': 11,
  'rate-limited': 12,
  'client-error': 13,
  'server-error': 14,
  'connection-error': 15,
};

const errorExitCode = (error: unknown, SDK: CreateProgramOptions['SDK']): number => {
  if (!error || typeof error !== 'object') return 1;
  return ERROR_EXIT_CODES[errorCode(error as Record<string, unknown>, SDK)] ?? 1;
};

// Actionable next step for the classes where one exists, surfaced beside the upstream message.
const errorHint = (
  error: Record<string, unknown>,
  clientOptions: readonly CliClientOptionDefinition[],
  environment: string | undefined,
): string | undefined => {
  const status = error.status;
  if (status === 401) return authHint(clientOptions, environment);
  // 403 is a permission failure, not a credential one: the request authenticated fine, so
  // telling the caller to set the auth env var would send it round the same loop again.
  if (status === 403) return 'Access denied. The credential is valid but lacks permission for this resource.';
  if (status === 404) return 'Resource not found. Check the identifier and path arguments.';
  if (status === 429) return 'Rate limited. Wait and retry, or reduce request frequency.';
  return undefined;
};

// Undefined when the SDK declares no authentication: there would be no variable to name, and a
// generic "set the required environment variable" would point at something that does not exist.
const authHint = (
  clientOptions: readonly CliClientOptionDefinition[],
  environment: string | undefined,
): string | undefined => {
  const authOptions = clientOptions.filter((option) => option.auth);
  if (authOptions.length === 0) return undefined;
  const flags = authOptions.map((option) => '--' + option.name).join(', ');
  const env = authOptions
    .map((option) => option.env)
    .filter((value): value is string => !!value)
    .join(', ');
  return (
    'Authentication failed. Run `' +
    loginCommandFor(environment) +
    '`, pass ' +
    flags +
    (env ? ', or set ' + env : '') +
    ', and try again.'
  );
};

/**
 * `--transform` and `--transform-error` as a command resolves them: its own value, else the
 * program's. The one place that decides, so the path the pre-request check reads is the path the
 * output then runs.
 */
const transformPaths = (
  command: Command,
): { readonly transform: string | undefined; readonly transformError: string | undefined } => {
  const own = command.opts<GlobalOptions>();
  const all = command.optsWithGlobals<GlobalOptions>();
  return {
    transform: own.transform ?? all.transform,
    transformError: own.transformError ?? all.transformError,
  };
};

const transformValue = (value: unknown, transform: string | undefined): unknown => {
  if (!transform) return value;
  const selected = getPath(value, transform);
  return selected === undefined ? value : selected;
};

const throwWebSocketEventError = (value: unknown): void => {
  if (!value || typeof value !== 'object') return;
  const record = value as Record<string, unknown>;
  if (record.type !== 'error') return;
  const error = record.error;
  if (error instanceof Error) throw error;
  throw new Error(typeof error === 'string' ? error : JSON.stringify(error ?? record));
};

const OUTPUT_FORMATS: readonly OutputFormat[] = ['auto', 'json', 'jsonl', 'pretty', 'raw', 'toon', 'yaml'];

// Reads `--format` / `--format-error` as Commander parses them, so a value outside the list is a usage
// error before anything runs rather than a silent `auto`. `explore` names an interactive viewer other
// CLIs for an API may ship and this one does not; it is read as `json`, which is what such a viewer
// prints when its output is not a terminal, with a one-line warning so the substitution is visible.
const formatOption = (command: Command, flag: string, value: string): OutputFormat => {
  const known = OUTPUT_FORMATS.find((format) => format === value.toLowerCase());
  if (known) return known;
  if (value.toLowerCase() === 'explore') {
    process.stderr.write(
      'warning: ' + flag + ' explore is not supported by this CLI; printing json instead\n',
    );
    return 'json';
  }
  return command.error(
    'error: invalid value ' +
      echoValue(value) +
      ' for ' +
      flag +
      ': expected one of ' +
      OUTPUT_FORMATS.join(', '),
    { exitCode: 2 },
  );
};

// Every value Commander hands over has been through `formatOption`, and so has a string
// `cli.flagDefaults` default (it is run through the option's parser); the fallback covers one that
// was not, such as a non-string hook default or an option a custom command registered itself.
const normalizeFormat = (value: string | undefined, fallback: OutputFormat): OutputFormat =>
  OUTPUT_FORMATS.find((format) => typeof value === 'string' && format === value.toLowerCase()) ?? fallback;

const normalizeMaxItems = (value: string | undefined): number | undefined => {
  if (value === undefined) return undefined;
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return undefined;
  return Math.trunc(parsed);
};

const isAsyncIterable = (value: unknown): value is AsyncIterable<unknown> =>
  !!value && typeof (value as { [Symbol.asyncIterator]?: unknown })[Symbol.asyncIterator] === 'function';
