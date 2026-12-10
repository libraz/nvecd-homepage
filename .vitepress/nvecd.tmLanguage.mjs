/**
 * TextMate grammar for nvecd's text protocol: request lines, reply lines and
 * the `nvecd-cli` rendering of a result set.
 *
 * Authored for Shiki's custom-language API. Every pattern maps to a standard
 * TextMate scope name, so the bundled github-light / github-dark themes colour
 * it with no extra CSS.
 *
 * Language id: `nvecd`.
 *
 * @type {import('vitepress').MarkdownOptions['languages'] extends (infer T)[] ? T : never}
 */
const grammar = {
  name: 'nvecd',
  scopeName: 'source.nvecd',
  patterns: [
    { include: '#comments' },
    { include: '#prompt' },
    { include: '#response' },
    { include: '#info-key' },
    { include: '#options' },
    { include: '#commands' },
    { include: '#subcommands' },
    { include: '#event-ops' },
    { include: '#booleans' },
    { include: '#placeholders' },
    { include: '#strings' },
    { include: '#numbers' },
    { include: '#brackets' },
    { include: '#alternation' }
  ],
  repository: {
    // `# ...` annotations in transcripts, and the `# Server` / `# EXPLAIN`
    // section markers the server itself emits.
    comments: {
      name: 'comment.line.number-sign.nvecd',
      match: '(^|\\s)#.*$'
    },

    // `> ` marks the request line in a request/reply transcript.
    prompt: {
      name: 'punctuation.separator.prompt.nvecd',
      match: '^>(?=\\s)'
    },

    // Reply framing: `OK <KIND>`, `ERROR <TOKEN>`, `+OK`, and the `END` terminator.
    response: {
      patterns: [
        {
          match: '^\\s*(OK|ERROR)\\b(?:[ \\t]+([A-Z][A-Z_]*)\\b)?',
          captures: {
            1: { name: 'support.function.response.nvecd' },
            2: { name: 'support.function.response.nvecd' }
          }
        },
        {
          name: 'support.function.response.nvecd',
          match: '^\\s*\\+OK\\b'
        },
        {
          name: 'support.function.response.nvecd',
          match: '^END$'
        }
      ]
    },

    // `key: value` lines of INFO, CACHE STATS, DUMP INFO and the status replies.
    'info-key': {
      match: '^\\s*([a-z_][A-Za-z0-9_.]*)(:)(?=\\s|$)',
      captures: {
        1: { name: 'support.type.property-name.nvecd' },
        2: { name: 'punctuation.separator.key-value.nvecd' }
      }
    },

    // Search and write options, `name=value`. Names are ASCII case-insensitive.
    options: {
      match:
        '(?<![\\w.])(?i:(mode|adaptive|filter|min_score|max_seeds|exclude_seen|exclude|diversify|explain|events_norm|fusion_method|explore|timestamp))(=)',
      captures: {
        1: { name: 'entity.other.attribute-name.nvecd' },
        2: { name: 'keyword.operator.assignment.nvecd' }
      }
    },

    // Command verbs.
    commands: {
      name: 'keyword.control.nvecd',
      match:
        '\\b(EVENT|VECSET|VECDEL|METASET|ITEMDEL|CTXDEL|CTXGET|SIMV|SIM|REC|TOP|INFO|CONFIG|DUMP|CACHE|DEBUG|REPLICATION|SET|GET|SHOW|AUTH)\\b'
    },

    // Words that follow a verb: CONFIG SHOW, DUMP SAVE, REPLICATION FOLLOW ...
    subcommands: {
      name: 'keyword.control.nvecd',
      match:
        '\\b(HELP|VERIFY|STATUS|SAVE|LOAD|STATS|CLEAR|ENABLE|DISABLE|ON|OFF|FOLLOW|PROMOTE|HANDOVER|VARIABLES|LIKE|FORCE|DISCARD)\\b'
    },

    // EVENT operations.
    'event-ops': {
      name: 'keyword.other.nvecd',
      match: '\\b(ADD|DEL)\\b'
    },

    booleans: {
      name: 'constant.language.nvecd',
      match: '\\b(true|false|null)\\b'
    },

    // Angle-bracket placeholders in syntax summaries: <id>, <top_k>, <ctx> ...
    placeholders: {
      name: 'variable.parameter.nvecd',
      match: '<[A-Za-z_][A-Za-z0-9_]*>'
    },

    strings: {
      name: 'string.quoted.double.nvecd',
      begin: '"',
      beginCaptures: {
        0: { name: 'punctuation.definition.string.begin.nvecd' }
      },
      end: '"|$',
      endCaptures: {
        0: { name: 'punctuation.definition.string.end.nvecd' }
      },
      patterns: [{ name: 'constant.character.escape.nvecd', match: '\\\\.' }]
    },

    // Scores, vector components, counts and timestamps; not digits inside an id.
    numbers: {
      name: 'constant.numeric.nvecd',
      match: '(?<![\\w.-])-?\\d+(?:\\.\\d+)?(?:[eE][-+]?\\d+)?(?![\\w.-])'
    },

    // Optional-group brackets in syntax summaries.
    brackets: {
      name: 'punctuation.section.brackets.nvecd',
      match: '[\\[\\]]'
    },

    // `a|b` alternatives in syntax summaries and `exclude=` lists.
    alternation: {
      name: 'keyword.operator.alternation.nvecd',
      match: '\\|'
    }
  }
}

export default grammar
