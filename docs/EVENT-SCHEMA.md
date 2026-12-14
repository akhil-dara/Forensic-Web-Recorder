# Event journal schema (derived)

Derived from 1 case(s) with `tools/describe-schema.js`. Every event carries the reserved provenance fields `event_id`, `event_sequence`, `event_schema_version`, `type`, `timestamp_utc`, `monotonic_ms`, `monotonic_ns`, `monotonic_clock`, `previous_event_hash`, `event_hash` assigned by the journal (callers cannot override them). Field presence is per event type; "always" means present on every observed event of that type.

## `analyst-finish`

1 observed · source: page.preload

| Field | Presence | Type | Example |
|---|---|---|---|
| `page_url` | always | string |  |
| `reason` | always | string | `analyst` |
| `source_id` | always | string | `page.preload` |
| `stripped_fields` | always | array |  |
| `tab_id` | always | string | `unknown` |
| `window_id` | always | string | `WIN-main` |

## `analyst-navigation`

1 observed

| Field | Presence | Type | Example |
|---|---|---|---|
| `action_id` | always | string | `ACT-00001` |
| `tab_id` | always | string | `TAB-001-9aw8` |
| `url` | always | string | `http://127.0.0.1:45451/start` |
| `window_id` | always | string | `WIN-main` |

## `analyst-note`

1 observed

| Field | Presence | Type | Example |
|---|---|---|---|
| `action_id` | always | string | `ACT-00016` |
| `author` | always | string | `root` |
| `page_url` | always | string | `http://127.0.0.1:45451/landing?via=http-redirect&auto=1` |
| `tab_id` | always | string | `TAB-001-9aw8` |
| `text` | always | string | `E2E analyst note` |
| `window_id` | always | string | `WIN-main` |

## `artifact-created`

14 observed · source: cdp.network

| Field | Presence | Type | Example |
|---|---|---|---|
| `artifact_id` | always | string | `CASE-20261105043032-42fd70-A000001` |
| `artifact_kind` | always | string | `response-body` |
| `download_id` | 7% | string | `DL-c24e7d41-e7a1-4f11-a6a2-a11cd720a4dd` |
| `page_url` | 93% | string | `http://127.0.0.1:45451/landing?via=http-redirect&auto=1` |
| `request_id` | 93% | string | `19133.2` |
| `sha256` | always | string | `6b7fa434f92a8b80aab02d9bf1a12e49ffcae424e4013a1c4f68b67e3d2b` |
| `size` | always | number | `70` |
| `source_id` | 93% | string | `cdp.network` |
| `source_url` | always | string | `http://127.0.0.1:45451/pixel.png` |
| `tab_id` | always | string | `TAB-001-9aw8` |
| `target_id` | 93% | string | `2` |
| `target_session_id` | 93% | null/string | `19F182C9A378848F675E86EFA1041563` |
| `target_type` | 93% | string | `page` |
| `target_url` | 7% | string |  |
| `window_id` | always | string | `WIN-main` |

## `before-unload`

11 observed · source: page.preload

| Field | Presence | Type | Example |
|---|---|---|---|
| `elapsed_ms` | always | number | `31` |
| `frame` | always | string | `top` |
| `frame_url` | 9% | string | `http://127.0.0.2:32859/inner` |
| `origin` | always | string | `null` |
| `page_url` | always | string | `about:blank` |
| `ready_state` | always | string | `complete` |
| `source_id` | always | string | `page.preload` |
| `stripped_fields` | always | array |  |
| `tab_id` | always | string | `TAB-001-9aw8` |
| `title` | always | string | `Popup fixture` |
| `visibility` | always | string | `visible` |
| `window_id` | always | string | `WIN-main` |

## `capability-call`

62 observed · source: page.preload

| Field | Presence | Type | Example |
|---|---|---|---|
| `capability` | always | string | `environment-snapshot` |
| `connection` | 27% | object |  |
| `device_memory` | 18% | number | `8` |
| `elapsed_ms` | always | number | `0` |
| `frame` | always | string | `top` |
| `frame_url` | 6% | string | `http://127.0.0.2:32859/inner` |
| `hardware_concurrency` | 27% | number | `4` |
| `intl` | 27% | object |  |
| `language` | 27% | string | `en-US` |
| `languages` | 27% | array |  |
| `max_touch_points` | 27% | number | `0` |
| `note` | 27% | string | `one snapshot per document; individual states are in `states`` |
| `origin` | always | string | `null` |
| `page_url` | always | string | `about:blank` |
| `platform` | 27% | string | `Linux x86_64` |
| `queried` | 27% | number | `24` |
| `ready_state` | always | string | `loading` |
| `screen` | 27% | object |  |
| `source_id` | always | string | `page.preload` |
| `states` | 27% | object |  |
| `stripped_fields` | always | array |  |
| `tab_id` | always | string | `TAB-001-9aw8` |
| `title` | always | string | `Landing fixture` |
| `user_agent` | 27% | string | `Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, l` |
| `user_agent_data` | 18% | object |  |
| `values` | 18% | object |  |
| `visibility` | always | string | `visible` |
| `webdriver` | 27% | boolean | `false` |
| `window` | 27% | object |  |
| `window_id` | always | string | `WIN-main` |

## `capture-policy`

1 observed

| Field | Presence | Type | Example |
|---|---|---|---|
| `audio` | always | string | `disabled` |
| `clipboard_hooks_note` | always | string | `page hooks observe attempts and results; the OS clipboard is` |
| `clipboard_plaintext_retained` | always | boolean | `false` |
| `journal` | always | string | `hash-linked-ndjson-fsynced-at-least-every-second` |
| `mode` | always | string | `full` |
| `netlog_capture_mode` | always | string | `everything` |
| `netlog_scope` | always | string | `process-wide-during-case` |
| `permissions_mode` | always | string | `ask` |
| `permissions_note` | always | string | `analyst is prompted per origin/permission; unanswered prompt` |
| `permissions_preallowed` | always | array |  |
| `related_targets` | always | array |  |
| `request_body_policy` | always | string | `best-effort-cdp-text-up-to-20MiB` |
| `response_body_policy` | always | string | `all-cdp-visible-responses-up-to-50MiB` |
| `simulation` | always | object |  |
| `video_fps` | always | number | `10` |
| `visual_scope` | always | string | `recorder-application-windows` |

## `capture-source-error`

2 observed

| Field | Presence | Type | Example |
|---|---|---|---|
| `message` | always | string | `No resource with given identifier found` |
| `source` | always | string | `Network.getResponseBody` |
| `tab_id` | always | string | `TAB-001-9aw8` |
| `target_session_id` | always | null |  |
| `window_id` | always | string | `WIN-main` |

## `change`

2 observed · source: page.preload

| Field | Presence | Type | Example |
|---|---|---|---|
| `action_id` | always | string | `ACT-00004` |
| `elapsed_ms` | always | number | `10387` |
| `field` | always | object |  |
| `frame` | always | string | `top` |
| `is_trusted` | always | boolean | `true` |
| `modifiers` | always | object |  |
| `origin` | always | string | `http://127.0.0.1:45451` |
| `page_url` | always | string | `http://127.0.0.1:45451/landing?via=http-redirect&auto=1` |
| `ready_state` | always | string | `complete` |
| `source_id` | always | string | `page.preload` |
| `stripped_fields` | always | array |  |
| `tab_id` | always | string | `TAB-001-9aw8` |
| `target` | always | object |  |
| `title` | always | string | `Landing fixture` |
| `visibility` | always | string | `visible` |
| `window_id` | always | string | `WIN-main` |

## `click`

8 observed · source: page.preload

| Field | Presence | Type | Example |
|---|---|---|---|
| `button` | always | number | `0` |
| `elapsed_ms` | always | number | `261` |
| `frame` | always | string | `top` |
| `is_trusted` | always | boolean | `false` |
| `modifiers` | always | object |  |
| `origin` | always | string | `http://127.0.0.1:45451` |
| `page_url` | always | string | `http://127.0.0.1:45451/landing?via=http-redirect&auto=1` |
| `ready_state` | always | string | `complete` |
| `source_id` | always | string | `page.preload` |
| `stripped_fields` | always | array |  |
| `synthetic` | always | boolean | `true` |
| `synthetic_note` | always | string | `dispatched by page script (event.isTrusted=false); not an an` |
| `tab_id` | always | string | `TAB-001-9aw8` |
| `target` | always | object |  |
| `title` | always | string | `Landing fixture` |
| `visibility` | always | string | `visible` |
| `window_id` | always | string | `WIN-main` |
| `x` | always | number | `0` |
| `y` | always | number | `0` |

## `clipboard-read-attempt`

1 observed · source: page.main-world-hooks

| Field | Presence | Type | Example |
|---|---|---|---|
| `content_length` | always | number | `0` |
| `elapsed_ms` | always | number | `2714` |
| `frame` | always | string | `top` |
| `method` | always | string | `navigator.clipboard (main world hook)` |
| `operation` | always | string | `read` |
| `origin` | always | string | `http://127.0.0.1:45451` |
| `page_url` | always | string | `http://127.0.0.1:45451/landing?via=http-redirect&auto=1` |
| `phase` | always | string | `attempt` |
| `plaintext_retained` | always | boolean | `false` |
| `ready_state` | always | string | `complete` |
| `redaction_reason` | always | string | `policy-clipboard-plaintext-disabled` |
| `source` | always | string | `main-world-hook` |
| `source_id` | always | string | `page.main-world-hooks` |
| `stripped_fields` | always | array |  |
| `tab_id` | always | string | `TAB-001-9aw8` |
| `title` | always | string | `Landing fixture` |
| `visibility` | always | string | `visible` |
| `window_id` | always | string | `WIN-main` |

## `clipboard-read-result`

1 observed · source: page.main-world-hooks

| Field | Presence | Type | Example |
|---|---|---|---|
| `elapsed_ms` | always | number | `2714` |
| `error` | always | object |  |
| `frame` | always | string | `top` |
| `method` | always | string | `navigator.clipboard (main world hook)` |
| `operation` | always | string | `read` |
| `origin` | always | string | `http://127.0.0.1:45451` |
| `outcome` | always | string | `failure` |
| `page_url` | always | string | `http://127.0.0.1:45451/landing?via=http-redirect&auto=1` |
| `phase` | always | string | `result` |
| `plaintext_retained` | always | boolean | `false` |
| `ready_state` | always | string | `complete` |
| `redaction_reason` | always | string | `policy-clipboard-plaintext-disabled` |
| `source` | always | string | `main-world-hook` |
| `source_id` | always | string | `page.main-world-hooks` |
| `stripped_fields` | always | array |  |
| `tab_id` | always | string | `TAB-001-9aw8` |
| `title` | always | string | `Landing fixture` |
| `visibility` | always | string | `visible` |
| `window_id` | always | string | `WIN-main` |

`content_hash` is left out, and `content_hash_withheld` says why, when the text read is 12 characters or fewer, or only digits (19 or fewer): a hash of such text could be reversed by trying values.

## `clipboard-write-attempt`

1 observed · source: page.main-world-hooks

| Field | Presence | Type | Example |
|---|---|---|---|
| `classification` | always | string | `powershell-like` |
| `content_hash` | always | string | `c90ac8c477ad16d3f2852c2ae6256281be2fe8f07d06bd7d2a4a4aeee39b` |
| `content_length` | always | number | `51` |
| `elapsed_ms` | always | number | `1012` |
| `frame` | always | string | `top` |
| `method` | always | string | `navigator.clipboard (main world hook)` |
| `operation` | always | string | `write` |
| `origin` | always | string | `http://127.0.0.1:45451` |
| `page_url` | always | string | `http://127.0.0.1:45451/landing?via=http-redirect&auto=1` |
| `phase` | always | string | `attempt` |
| `plaintext_retained` | always | boolean | `false` |
| `ready_state` | always | string | `complete` |
| `redaction_reason` | always | string | `policy-clipboard-plaintext-disabled` |
| `source` | always | string | `main-world-hook` |
| `source_id` | always | string | `page.main-world-hooks` |
| `stripped_fields` | always | array |  |
| `tab_id` | always | string | `TAB-001-9aw8` |
| `title` | always | string | `Landing fixture` |
| `visibility` | always | string | `visible` |
| `window_id` | always | string | `WIN-main` |

## `clipboard-write-result`

1 observed · source: page.main-world-hooks

| Field | Presence | Type | Example |
|---|---|---|---|
| `elapsed_ms` | always | number | `1012` |
| `error` | always | object |  |
| `frame` | always | string | `top` |
| `method` | always | string | `navigator.clipboard (main world hook)` |
| `operation` | always | string | `write` |
| `origin` | always | string | `http://127.0.0.1:45451` |
| `outcome` | always | string | `failure` |
| `page_url` | always | string | `http://127.0.0.1:45451/landing?via=http-redirect&auto=1` |
| `phase` | always | string | `result` |
| `plaintext_retained` | always | boolean | `false` |
| `ready_state` | always | string | `complete` |
| `redaction_reason` | always | string | `policy-clipboard-plaintext-disabled` |
| `source` | always | string | `main-world-hook` |
| `source_id` | always | string | `page.main-world-hooks` |
| `stripped_fields` | always | array |  |
| `tab_id` | always | string | `TAB-001-9aw8` |
| `title` | always | string | `Landing fixture` |
| `visibility` | always | string | `visible` |
| `window_id` | always | string | `WIN-main` |

## `console`

26 observed · source: cdp.console

| Field | Presence | Type | Example |
|---|---|---|---|
| `args` | always | array |  |
| `execution_context_id` | always | number | `2` |
| `level` | always | string | `warning` |
| `page_url` | always | string | `about:blank` |
| `source_id` | always | string | `cdp.console` |
| `stack_trace` | always | object |  |
| `tab_id` | always | string | `TAB-001-9aw8` |
| `target_id` | always | string | `2` |
| `target_session_id` | always | null/string | `19F182C9A378848F675E86EFA1041563` |
| `target_type` | always | string | `page` |
| `target_url` | 4% | string |  |
| `timestamp_browser` | always | number | `1793853032544.521` |
| `window_id` | always | string | `WIN-main` |

## `console-log-entry`

10 observed · source: cdp.console

| Field | Presence | Type | Example |
|---|---|---|---|
| `level` | always | string | `warning` |
| `line_number` | always | number | `2` |
| `page_url` | always | string | `http://127.0.0.1:45451/landing?via=http-redirect&auto=1` |
| `source` | always | string | `javascript` |
| `source_id` | always | string | `cdp.console` |
| `tab_id` | always | string | `TAB-001-9aw8` |
| `target_id` | always | string | `918C575ED5209DC838A2159B36A4AE22` |
| `target_session_id` | always | string | `C745CD57B0A4538544E85D638405E829` |
| `target_type` | always | string | `service_worker` |
| `target_url` | always | string | `http://127.0.0.1:45451/sw.js` |
| `text` | always | string | `Event handler of 'push' event must be added on the initial e` |
| `timestamp_browser` | always | number | `1793853034889.341` |
| `window_id` | always | string | `WIN-main` |

## `context-menu-command`

1 observed

| Field | Presence | Type | Example |
|---|---|---|---|
| `action_id` | always | string | `ACT-00015` |
| `command_id` | always | string | `open-link-background-tab` |
| `context_kind` | always | string | `link` |
| `link_url` | always | string | `http://127.0.0.1:45451/popup` |
| `menu_id` | always | string | `MENU-4abe436f` |
| `outcome` | always | string | `success` |
| `popup_id` | always | string | `POP-0659a6e5` |
| `relation_confidence` | always | string | `direct` |
| `tab_id` | always | string | `TAB-001-9aw8` |
| `trigger_action_id` | always | string | `ACT-00013` |
| `window_id` | always | string | `WIN-main` |

## `context-menu-dismissed`

1 observed

| Field | Presence | Type | Example |
|---|---|---|---|
| `action_id` | always | string | `ACT-00009` |
| `menu_id` | always | string | `MENU-5cbe6ae9` |
| `reason` | always | string | `outside-click` |
| `tab_id` | always | string | `TAB-001-9aw8` |
| `window_id` | always | string | `WIN-main` |

## `context-menu-opened`

2 observed

| Field | Presence | Type | Example |
|---|---|---|---|
| `action_id` | always | string | `ACT-00009` |
| `alt_text` | always | string |  |
| `capability_status` | always | string | `captured` |
| `context_kind` | always | string | `page` |
| `edit_flags` | always | object |  |
| `frame_id` | always | string | `9287CA26E30111F81BCAD38956A5B222` |
| `frame_is_main` | always | boolean | `true` |
| `frame_url` | always | string | `http://127.0.0.1:45451/landing?via=http-redirect&auto=1` |
| `has_image_contents` | always | boolean | `false` |
| `input_field_type` | always | string | `none` |
| `is_editable` | always | boolean | `false` |
| `items` | always | array |  |
| `link_text` | always | string | `Open popup` |
| `link_url` | always | string | `http://127.0.0.1:45451/popup` |
| `media_type` | always | string | `none` |
| `menu_id` | always | string | `MENU-5cbe6ae9` |
| `menu_source_type` | always | string | `mouse` |
| `misspelled_word_present` | always | boolean | `false` |
| `page_url` | always | string | `http://127.0.0.1:45451/landing?via=http-redirect&auto=1` |
| `selection_length` | always | number | `0` |
| `selection_text` | always | string |  |
| `src_url` | always | string |  |
| `tab_id` | always | string | `TAB-001-9aw8` |
| `title_text` | always | string |  |
| `window_id` | always | string | `WIN-main` |
| `x` | always | number | `674` |
| `y` | always | number | `331` |

## `contextmenu`

2 observed · source: page.preload

| Field | Presence | Type | Example |
|---|---|---|---|
| `action_id` | always | string | `ACT-00010` |
| `button` | always | number | `2` |
| `elapsed_ms` | always | number | `10591` |
| `frame` | always | string | `top` |
| `is_trusted` | always | boolean | `true` |
| `modifiers` | always | object |  |
| `origin` | always | string | `http://127.0.0.1:45451` |
| `page_url` | always | string | `http://127.0.0.1:45451/landing?via=http-redirect&auto=1` |
| `ready_state` | always | string | `complete` |
| `source_id` | always | string | `page.preload` |
| `stripped_fields` | always | array |  |
| `tab_id` | always | string | `TAB-001-9aw8` |
| `target` | always | object |  |
| `title` | always | string | `Landing fixture` |
| `visibility` | always | string | `visible` |
| `window_id` | always | string | `WIN-main` |
| `x` | always | number | `674` |
| `y` | always | number | `195` |

## `copy`

1 observed · source: page.preload

| Field | Presence | Type | Example |
|---|---|---|---|
| `elapsed_ms` | always | number | `1013` |
| `frame` | always | string | `top` |
| `is_trusted` | always | boolean | `false` |
| `modifiers` | always | object |  |
| `origin` | always | string | `http://127.0.0.1:45451` |
| `page_url` | always | string | `http://127.0.0.1:45451/landing?via=http-redirect&auto=1` |
| `plaintext_retained` | always | boolean | `false` |
| `ready_state` | always | string | `complete` |
| `redaction_reason` | always | string | `policy-clipboard-plaintext-disabled` |
| `source_id` | always | string | `page.preload` |
| `stripped_fields` | always | array |  |
| `synthetic` | always | boolean | `true` |
| `synthetic_note` | always | string | `dispatched by page script (event.isTrusted=false); not an an` |
| `tab_id` | always | string | `TAB-001-9aw8` |
| `target` | always | object |  |
| `title` | always | string | `Landing fixture` |
| `visibility` | always | string | `visible` |
| `window_id` | always | string | `WIN-main` |

Copied text is kept in memory only; the event holds `selection_length` and `selection_sha256`. A copy or cut from a field that looks sensitive gives `selection_withheld` and the length only (the text is still compared, in memory, with what the page writes toward the clipboard). A `main-world-hook-event` for `key-listener-added` or `secret-field-read` keeps up to 16 `caller` frames read from call sites (`eval: true` on a frame of eval code, whose address is where the eval was) and `hook_data.stack_cut` says whether the stack went on; `storage-write` and `cookie-write` give `value_hash_withheld` in place of `value_hash` when the value is one typed into a sensitive field.

## `debugger-attached`

6 observed

| Field | Presence | Type | Example |
|---|---|---|---|
| `protocol_version` | always | string | `1.3` |
| `tab_id` | always | string | `TAB-001-9aw8` |
| `web_contents_id` | always | number | `2` |
| `window_id` | always | string | `WIN-main` |

## `debugger-detached`

6 observed

| Field | Presence | Type | Example |
|---|---|---|---|
| `reason` | always | string | `target closed` |
| `tab_id` | always | string | `TAB-001-9aw8` |
| `window_id` | always | string | `WIN-main` |

## `did-navigate`

10 observed

| Field | Presence | Type | Example |
|---|---|---|---|
| `http_response_code` | always | number | `200` |
| `http_status_text` | always | string | `OK` |
| `page_url` | always | string | `http://127.0.0.1:45451/landing?via=http-redirect&auto=1` |
| `tab_id` | always | string | `TAB-001-9aw8` |
| `url` | always | string | `http://127.0.0.1:45451/landing?via=http-redirect&auto=1` |
| `window_id` | always | string | `WIN-main` |

## `did-redirect-navigation`

1 observed

| Field | Presence | Type | Example |
|---|---|---|---|
| `in_place` | always | boolean | `false` |
| `is_main_frame` | always | boolean | `true` |
| `page_url` | always | string | `about:blank` |
| `tab_id` | always | string | `TAB-001-9aw8` |
| `url` | always | string | `http://127.0.0.1:45451/landing?via=http-redirect&auto=1` |
| `window_id` | always | string | `WIN-main` |

## `dom-mutation-summary`

15 observed · source: page.preload

| Field | Presence | Type | Example |
|---|---|---|---|
| `added_fields` | | number | `1` |
| `added_nodes` | always | number | `43` |
| `added_text_chars` | | number | `355` |
| `batches` | always | number | `1` |
| `elapsed_ms` | always | number | `509` |
| `first_at` | always | number | `1793853032583` |
| `frame` | always | string | `top` |
| `frame_url` | 7% | string | `http://127.0.0.2:32859/inner` |
| `mutation_count` | always | number | `43` |
| `note` | always | string | `mutations coalesced over the window; counts are totals` |
| `origin` | always | string | `http://127.0.0.1:45451` |
| `page_url` | always | string | `http://127.0.0.1:45451/landing?via=http-redirect&auto=1` |
| `ready_state` | always | string | `complete` |
| `removed_nodes` | always | number | `0` |
| `sample_targets` | always | array |  |
| `source_id` | always | string | `page.preload` |
| `stripped_fields` | always | array |  |
| `tab_id` | always | string | `TAB-001-9aw8` |
| `title` | always | string | `Landing fixture` |
| `visibility` | always | string | `visible` |
| `window_id` | always | string | `WIN-main` |
| `window_ms` | always | number | `505` |

## `dom-ready`

10 observed

| Field | Presence | Type | Example |
|---|---|---|---|
| `page_url` | always | string | `http://127.0.0.1:45451/landing?via=http-redirect&auto=1` |
| `tab_id` | always | string | `TAB-001-9aw8` |
| `window_id` | always | string | `WIN-main` |

## `dom-snapshot`

16 observed

| Field | Presence | Type | Example |
|---|---|---|---|
| `artifact_id` | always | string | `CASE-20261105043032-42fd70-A000003` |
| `page_url` | always | string | `http://127.0.0.1:45451/landing?via=http-redirect&auto=1` |
| `reason` | always | string | `load` |
| `sha256` | always | string | `de2a1174ceb2d41dd90d306b1745fb554ba95cfff2bb01c36e6d8d94face` |
| `size` | always | number | `5841` |
| `tab_id` | always | string | `TAB-001-9aw8` |
| `window_id` | always | string | `WIN-main` |
| `sensitive_values_withheld` | when any | number | `1` (the value attribute of that many text-entry inputs that look sensitive was emptied in the saved copy; `note` says so) |
| `typed_values_withheld` | when any | number | `1` (other attributes whose whole value was a value typed into a sensitive field on that tab, emptied in the saved copy) |

## `download-complete`

1 observed

| Field | Presence | Type | Example |
|---|---|---|---|
| `artifact_id` | always | string | `CASE-20261105043032-42fd70-A000008` |
| `artifact_status` | always | string | `captured` |
| `download_id` | always | string | `DL-c24e7d41-e7a1-4f11-a6a2-a11cd720a4dd` |
| `filename` | always | string | `fwr-fixture.txt` |
| `received_bytes` | always | number | `39` |
| `sha256` | always | string | `187b61867628a86f6adeffb44f156a70233e157ebcc7a3f572ac6659f626` |
| `size` | always | number | `39` |
| `state` | always | string | `completed` |
| `tab_id` | always | string | `TAB-001-9aw8` |
| `total_bytes` | always | number | `39` |
| `window_id` | always | string | `WIN-main` |

## `download-progress`

1 observed

| Field | Presence | Type | Example |
|---|---|---|---|
| `download_id` | always | string | `DL-c24e7d41-e7a1-4f11-a6a2-a11cd720a4dd` |
| `paused` | always | boolean | `false` |
| `received_bytes` | always | number | `0` |
| `state` | always | string | `progressing` |
| `tab_id` | always | string | `TAB-001-9aw8` |
| `total_bytes` | always | number | `39` |
| `window_id` | always | string | `WIN-main` |

## `download-start`

1 observed

| Field | Presence | Type | Example |
|---|---|---|---|
| `content_disposition` | always | string | `attachment; filename="fwr-fixture.txt"` |
| `download_id` | always | string | `DL-c24e7d41-e7a1-4f11-a6a2-a11cd720a4dd` |
| `filename` | always | string | `fwr-fixture.txt` |
| `has_user_gesture` | always | boolean | `false` |
| `initiator` | always | string | `page-or-analyst` |
| `mime_type` | always | string | `text/plain` |
| `start_time` | always | number | `1793853033.092688` |
| `suggested_filename` | always | string | `fwr-fixture.txt` |
| `tab_id` | always | string | `TAB-001-9aw8` |
| `tab_state` | always | string | `live` |
| `total_bytes` | always | number | `39` |
| `url` | always | string | `http://127.0.0.1:45451/sample.txt` |
| `url_chain` | always | array |  |
| `window_id` | always | string | `WIN-main` |

## `download-will-begin`

1 observed · source: cdp.page

| Field | Presence | Type | Example |
|---|---|---|---|
| `frame_id` | always | string | `3364677532151C284DD09D82808A9AE9` |
| `guid` | always | string | `ecf68965-1442-436a-a156-560359ed807c` |
| `page_url` | always | string | `http://127.0.0.1:45451/landing?via=http-redirect&auto=1` |
| `source_id` | always | string | `cdp.page` |
| `suggested_filename` | always | string | `fwr-fixture.txt` |
| `tab_id` | always | string | `TAB-001-9aw8` |
| `target_id` | always | string | `2` |
| `target_session_id` | always | null |  |
| `target_type` | always | string | `page` |
| `url` | always | string | `http://127.0.0.1:45451/sample.txt` |
| `window_id` | always | string | `WIN-main` |

## `focusin`

2 observed · source: page.preload

| Field | Presence | Type | Example |
|---|---|---|---|
| `elapsed_ms` | always | number | `10590` |
| `frame` | always | string | `top` |
| `is_trusted` | always | boolean | `true` |
| `modifiers` | always | object |  |
| `origin` | always | string | `http://127.0.0.1:45451` |
| `page_url` | always | string | `http://127.0.0.1:45451/landing?via=http-redirect&auto=1` |
| `ready_state` | always | string | `complete` |
| `source_id` | always | string | `page.preload` |
| `stripped_fields` | always | array |  |
| `tab_id` | always | string | `TAB-001-9aw8` |
| `target` | always | object |  |
| `title` | always | string | `Landing fixture` |
| `visibility` | always | string | `visible` |
| `window_id` | always | string | `WIN-main` |

## `focusout`

2 observed · source: page.preload

| Field | Presence | Type | Example |
|---|---|---|---|
| `elapsed_ms` | always | number | `10591` |
| `frame` | always | string | `top` |
| `is_trusted` | always | boolean | `true` |
| `modifiers` | always | object |  |
| `origin` | always | string | `http://127.0.0.1:45451` |
| `page_url` | always | string | `http://127.0.0.1:45451/landing?via=http-redirect&auto=1` |
| `ready_state` | always | string | `complete` |
| `source_id` | always | string | `page.preload` |
| `stripped_fields` | always | array |  |
| `tab_id` | always | string | `TAB-001-9aw8` |
| `target` | always | object |  |
| `title` | always | string | `Landing fixture` |
| `visibility` | always | string | `visible` |
| `window_id` | always | string | `WIN-main` |

## `frame-attached`

2 observed · source: cdp.page

| Field | Presence | Type | Example |
|---|---|---|---|
| `frame_id` | always | string | `DE06B7F7B2EBCF64FB0766E119F12D1C` |
| `page_url` | always | string | `http://127.0.0.1:45451/framed?inner=http%3A%2F%2F127.0.0.2%3` |
| `parent_frame_id` | always | string | `3364677532151C284DD09D82808A9AE9` |
| `source_id` | always | string | `cdp.page` |
| `tab_id` | always | string | `TAB-001-9aw8` |
| `target_id` | always | string | `2` |
| `target_session_id` | always | null |  |
| `target_type` | always | string | `page` |
| `window_id` | always | string | `WIN-main` |

## `frame-detached`

3 observed · source: cdp.page

| Field | Presence | Type | Example |
|---|---|---|---|
| `frame_id` | always | string | `DE06B7F7B2EBCF64FB0766E119F12D1C` |
| `page_url` | always | string | `http://127.0.0.1:45451/framed?inner=http%3A%2F%2F127.0.0.2%3` |
| `reason` | always | string | `swap` |
| `source_id` | always | string | `cdp.page` |
| `tab_id` | always | string | `TAB-001-9aw8` |
| `target_id` | always | string | `2` |
| `target_session_id` | always | null |  |
| `target_type` | always | string | `page` |
| `window_id` | always | string | `WIN-main` |

## `frame-requested-navigation`

2 observed · source: cdp.page

| Field | Presence | Type | Example |
|---|---|---|---|
| `disposition` | always | string | `currentTab` |
| `frame_id` | always | string | `DE06B7F7B2EBCF64FB0766E119F12D1C` |
| `page_url` | always | string | `http://127.0.0.1:45451/framed?inner=http%3A%2F%2F127.0.0.2%3` |
| `reason` | always | string | `initialFrameNavigation` |
| `source_id` | always | string | `cdp.page` |
| `tab_id` | always | string | `TAB-001-9aw8` |
| `target_id` | always | string | `2` |
| `target_session_id` | always | null |  |
| `target_type` | always | string | `page` |
| `url` | always | string | `http://127.0.0.2:32859/inner` |
| `window_id` | always | string | `WIN-main` |

## `geolocation-override-applied`

7 observed

| Field | Presence | Type | Example |
|---|---|---|---|
| `accuracy` | always | number | `50` |
| `label` | always | string | `London, UK` |
| `latitude` | always | number | `51.5074` |
| `longitude` | always | number | `-0.1278` |
| `note` | always | string | `the page receives these coordinates when geolocation is gran` |
| `tab_id` | always | string | `TAB-001-9aw8` |
| `target` | always | string | `page` |
| `target_session_id` | always | null/string | `19F182C9A378848F675E86EFA1041563` |
| `window_id` | always | string | `WIN-main` |

## `health-status`

12 observed · source: page.clipboard, netlog, downloads, video.win-main, cdp.network, context-menu, video.win-popup-002

| Field | Presence | Type | Example |
|---|---|---|---|
| `change_kind` | always | string | `status` |
| `previous_status` | 75% | string | `pending` |
| `reason` | always | string/null | `plaintext-not-retained-by-policy; length, hash and classific` |
| `source_id` | always | string | `page.clipboard` |
| `status` | always | string | `redacted` |

## `hover`

1 observed · source: page.preload

| Field | Presence | Type | Example |
|---|---|---|---|
| `elapsed_ms` | always | number | `10590` |
| `frame` | always | string | `top` |
| `origin` | always | string | `http://127.0.0.1:45451` |
| `page_url` | always | string | `http://127.0.0.1:45451/landing?via=http-redirect&auto=1` |
| `ready_state` | always | string | `complete` |
| `source_id` | always | string | `page.preload` |
| `stripped_fields` | always | array |  |
| `tab_id` | always | string | `TAB-001-9aw8` |
| `target` | always | object |  |
| `title` | always | string | `Landing fixture` |
| `visibility` | always | string | `visible` |
| `window_id` | always | string | `WIN-main` |

## `input`

3 observed · source: page.preload

| Field | Presence | Type | Example |
|---|---|---|---|
| `action_id` | always | string | `ACT-00002` |
| `elapsed_ms` | always | number | `10237` |
| `field` | always | object |  |
| `frame` | always | string | `top` |
| `is_trusted` | always | boolean | `true` |
| `origin` | always | string | `http://127.0.0.1:45451` |
| `page_url` | always | string | `http://127.0.0.1:45451/landing?via=http-redirect&auto=1` |
| `ready_state` | always | string | `complete` |
| `source_id` | always | string | `page.preload` |
| `stripped_fields` | always | array |  |
| `tab_id` | always | string | `TAB-001-9aw8` |
| `target` | always | object |  |
| `title` | always | string | `Landing fixture` |
| `visibility` | always | string | `visible` |
| `window_id` | always | string | `WIN-main` |

`field` holds `name`, `id`, `type`, `value_length`, `sensitive`, and for a field that is not sensitive `value` and `value_hash` (SHA-256). A sensitive field gives `value_length` only: no value and no hash (a hash of each typed prefix could be reversed one character at a time). A check box or radio button adds `checked`. An input or keydown event in a box of a code row carries `code_box` (`group_id`, `index`, `size`), and one `field-group` event per row gives `group_id`, `boxes` and the boxes' `members` (name, id, type, autocomplete, inputmode; never values). A `typed-secret-sent` finding for such a row carries `code_boxes`, `boxes_entered_by_input`, `page_host` and `same_site`. A pointer, click, focus, hover or key event on a key of an on-screen keypad carries `keypad_key` (`keypad_id`, `kind`: character, clear or back) and `position_withheld`, with no text, name, attributes or coordinates of the key; `on-screen-keypad` (`keypad_id`, `keys`) is journaled once per keypad; `field-value-set` gives a field whose length changed after a key click with no input event (`field` with `value_length` only, `change.from_length`, `change.to_length`, `readonly`, `hidden`, `read_after_ms`); a `typed-secret-sent` finding for the clicked sequence carries `keypad_keys`. `finish-page-left` (`tab_id`, `page_url`, `to`, `by`) marks a page the recorder took to about:blank at finish; a `network-request` from the session network layer (`source_id` session.webrequest) carries `post_data_base64` when its body is not text; a `network-body-decoded` part read from strings inside an already-decoded body carries `nested_in` (the outer format); in a sensitive field a `keydown` gives `[REDACTED]` for `key` and `code` unless the key is a named control key. `page-content-sent-over-channel` (`channel`, `channel_label`, `content_kind`, `format`, `message_bytes`, `read_chars`, `peer`, `ref_event_id`, `message_kept: false`) says a WebRTC data-channel or WebTransport message was the page's content; `typed-text-encrypted` carries `sensitive: false` for an ordinary field, and `typed-text-sent-encrypted` (`field_label`, `host`, `same_site`, `encrypt_event_id`, `ref_event_id`) is its output found in what was sent; DevTools network events journaled after `finish-page-left` keep the left page as `page_url`. A run of trusted printable keys that no input event followed is kept by the page preload in memory and handed to the watcher as a field's value is: a finding made from such a run (`typed-secret-sent`, `typed-text-encrypted`, `typed-text-sent-encrypted`, `typed-value-hash-sent`, `typed-text-stored`) carries `key_run: true`, and its `field_label` is the field's name followed by "(keys that gave no input event)", or "the page, outside any field (keys with no input event)"; `sensitive` is true for keys the recorder withholds (a sensitive field) and false for keys that are in the journal. A `web-crypto-encrypt` or `script-crypto-encrypt` event carries `journaled_after_ms` when the call was handed over that long after it was made, the recorder having waited to learn whether the key pressed just before it gave an input event. `capture-policy` carries `keys_without_input_followed: true` and a note. A `typed-secret-sent` finding for a row of code boxes can carry `per_box: true`: the code left one character per request, each box's character as the value of one name at one address (or as the last part of the address path under one directory); `encoding` says which, `request_event_ids` cites the requests (up to eight), `ref_event_id` the last of them, and the finding's `url` has no query and no path part holding a digit. A `typed-value-hash-sent` finding carries `code_boxes` (or `keypad_keys`) when the hash is of a code typed in boxes (or clicked on a keypad). `page-markup-sent` says that a payload carried a run of the page's own markup (its HTML as in the recorder's last DOM snapshot of that tab, comments and the contents of script and style elements left out): `host`, `url` (no query; the path withheld when the match was in the address), `where`, `encoding`, `matched_windows`, `approx_chars`, `page_markup_length`, `snapshot_reason`, `snapshot_artifact_id`, `snapshot_after_request` when the snapshot was taken after the request, `page_host`, `other_site`, `ref_event_id` and `occurrence` (at most 40 per tab and host); never the markup. `page-text-sent` has the same fields for the page's visible text (`page_text_length`, `page_text_sha256`). A decoded part (`network-body-decoded`, `websocket-frame-decoded`) can have `format: lz-utf8` (LZ-UTF8 data found as base64 in a text payload), with `back_references` and `checksum_verified: false`; the format has no checksum, and `note` says what was checked. `recorder-live-analysis-window` (at most 20 per case) says that the cues shown while recording are now computed over fewer, or again more, of the latest events: `took_ms` (the last pass), `events_in_case`, `window_before`, `window_now` and a note; it concerns the live view only, never what is journaled. A response body is fetched outside the ordered handling of a tab's DevTools events: `response-body-captured`, `response-body-unavailable` and the `artifact-created` beside them are journaled when the body arrives, always after the `network-complete` of the request they name (`request_id`), and possibly after later events of the tab. A `dom-snapshot` (and the `screenshot` beside it) can have `reason: in-page-navigation` (taken a second after the main frame changed its address without loading, at most every 3 s per tab, less often while the snapshots come out the same) or `reason: sensitive-field-input` (the page as it was when a sensitive field of that page address was first typed into; what was typed is emptied in the copy as in every snapshot); a stop of loading that follows only in-page navigations no longer gives a snapshot with reason `load`. A `dom-snapshot` can also have `reason: after-click`, `after-submit`, `after-paste`, `after-drop`, `after-file-chosen`, `after-copy` or `after-clipboard-write` (the page 0.8 s after that action, at most every 3 s per tab and sixty per tab; `dom-snapshot-limit` says once when sixty is reached); a snapshot asked for by an action, an in-page navigation or the first input into a sensitive field is not written, and gives no event, when the page reads the same as in the tab's last snapshot. `websocket-frame-sent` carries `wall_time` (seconds), the time the frame was sent on the wall clock: DevTools' own time for the frame plus the difference between the two clocks seen on the tab's latest request. A decoded part can have `format: snappy` (a Snappy block that is the whole body or binary frame, or all of it after up to 256 bytes of printable text, `compressed_offset`), with `back_references` and `checksum_verified: false`; Snappy has no signature and no checksum, and `note` says what was checked. A `page-text-sent` event can have `in_pieces: true` in place of `matched_windows`: `matched_pieces` separate runs of the page's visible text (each the text between two tags of the snapshot, known by its first 28 characters) were found in the payload, `approx_chars` characters of them in all, of the `page_text_runs` runs the snapshot had; never the text. A `dom-mutation-summary` counts what the page added once its document had loaded: `added_text_chars` (characters of text in added nodes, at most 60 nodes a window; script, style, template and frame elements left out) and `added_fields` (text-entry fields among them); a `dom-snapshot` and its `screenshot` can have `reason: page-changed` (the page added 300 characters of text or a field by itself), and `dom-snapshot-limit` then has `reason: page-changed` and `limit: 20`. `sensitive` is no longer true for a field only because "keyword" or "privately" is in its name, label or placeholder, or because a search box (type search, role searchbox or combobox, enterkeyhint search) sets `autocomplete="new-password"`: such a field gives `value` as any ordinary field does. Cases recorded earlier keep `sensitive: true` for them. A sensitive field's `field` has `sensitive_by`: the attribute and the words of it that matched the rule (`type: password`, `name: key`, `placeholder: cvv`, `several attributes together: account number`), or that it is one of the one-character boxes of a code, or changed within 1.5 s of a click on a key of an on-screen keypad; never anything typed. The word cookie in a label or placeholder no longer makes a field sensitive. `lure-text-in-markup` says that a DOM snapshot's HTML held run-dialog or terminal instructions: `where` (`script code` or `element text`), `families`, `matches` (the matched words with a little context), `clipboard_write_in_same_script` and `script_chars` for a script, `snapshot_reason` and `snapshot_artifact_id`; whether the words were on screen is what `lure-text-detected` records, not this event. `contract-read-result` (derived, at most 40 a case) says what a JSON-RPC answer held when its result was an ABI string or bytes value: `kind` (`address`, `script`, `text`, `opaque`), `length`, `layers`, `decoded_length`, `addresses`, `preview` (the first 300 characters of what is text), `rpc_host`, `rpc_id`, `request_id` and the body's `artifact_id`. `runtime-code-watch-started` (`reason`) says from when a tab's run-time code is recorded, and `code-run-from-string` (source `cdp.debugger`) is one piece of it: `length`, `sha256`, `starts_with` (200 characters), `caller` (`url`, `function_name`, `line`, `column`), `artifact_id` of the source, `clickfix_instructions` and `clipboard_write_in_code` when found, `source_withheld` when the source is not kept; `code-run-from-string-limit` when 80 were recorded for a tab; a `contract-read-result` of kind script has `decoded_sha256`. The `kind` of a `contract-read-result` can be `command` (text that is a command line). The `target` of a pointer event (click, pointerdown, pointerup, dblclick, contextmenu) has `link` when the element is a link or is inside one: `href` (the address as the browser resolves it), `text` (the words of the link) and `same_element` when the element is the link itself. Since `selection` (a selection the analyst made: `by` pointer or keys, `selection_length`, `selection_text` (the first 300 characters; `selection_text_cut` when there were more), `in_field`, `target`; in a field treated as sensitive `selection_withheld` and no text); `auxclick` (a click with the middle button, with the fields of `click`); and a `scroll` event has `input_checked`, and, when a trusted wheel movement, scrolling key or pointer press came within a second before it, `input_before` (wheel, key or pointer), `input_ms_before`, `input_key` and `wheel_delta_y`.

## `keydown`

2 observed · source: page.preload

| Field | Presence | Type | Example |
|---|---|---|---|
| `action_id` | always | string | `ACT-00005` |
| `code` | always | string | `KeyX` |
| `elapsed_ms` | always | number | `10388` |
| `frame` | always | string | `top` |
| `is_trusted` | always | boolean | `true` |
| `key` | always | string | `[REDACTED]` |
| `modifiers` | always | object |  |
| `origin` | always | string | `http://127.0.0.1:45451` |
| `page_url` | always | string | `http://127.0.0.1:45451/landing?via=http-redirect&auto=1` |
| `ready_state` | always | string | `complete` |
| `source_id` | always | string | `page.preload` |
| `stripped_fields` | always | array |  |
| `tab_id` | always | string | `TAB-001-9aw8` |
| `target` | always | object |  |
| `title` | always | string | `Landing fixture` |
| `visibility` | always | string | `visible` |
| `window_id` | always | string | `WIN-main` |

## `main-world-hook-event`

87 observed · source: page.main-world-hooks

| Field | Presence | Type | Example |
|---|---|---|---|
| `capability` | always | string | `nearby-devices` |
| `elapsed_ms` | always | number | `24` |
| `frame` | always | string | `top` |
| `hook_data` | always | object |  |
| `hook_event_name` | always | string | `simulated-api-defined` |
| `origin` | always | string | `null` |
| `outcome` | 11% | string | `granted` |
| `page_url` | always | string | `about:blank` |
| `ready_state` | always | string | `complete` |
| `source` | always | string | `main-world-hook` |
| `source_id` | always | string | `page.main-world-hooks` |
| `stripped_fields` | always | array |  |
| `tab_id` | always | string | `TAB-001-9aw8` |
| `title` | always | string | `Landing fixture` |
| `url` | 3% | string | `/popup?named=1` |
| `visibility` | always | string | `visible` |
| `window_id` | always | string | `WIN-main` |

## `main-world-hooks-installed`

10 observed

| Field | Presence | Type | Example |
|---|---|---|---|
| `already_installed` | always | boolean | `true` |
| `hooks` | when the hooks were installed at dom-ready (already_installed false) | object |  |
| `note` | when already_installed is true () | string | `the hooks were installed when this document was created; the status of each hook is in the main-world-hooks-ready event of this document` |
| `page_url` | always | string | `http://127.0.0.1:45451/landing?via=http-redirect&auto=1` |
| `tab_id` | always | string | `TAB-001-9aw8` |
| `window_id` | always | string | `WIN-main` |

Each document the hooks are installed in also gets a `main-world-hook-event` named `main-world-hooks-ready` (frame top or subframe). Its `hook_data.hooks` gives the status of every hook (wrapped, failed, absent, quarantined, observed) and `hook_data.hooked` the number wrapped; a hook that failed to wrap is also a capture-health issue of `page.main-world-hooks`.

## `main-world-hooks-scheduled`

6 observed

| Field | Presence | Type | Example |
|---|---|---|---|
| `identifier` | always | string | `1` |
| `mechanism` | always | string | `Page.addScriptToEvaluateOnNewDocument` |
| `tab_id` | always | string | `TAB-001-9aw8` |
| `window_id` | always | string | `WIN-main` |

## `manual-screenshot`

1 observed · source: page.preload

| Field | Presence | Type | Example |
|---|---|---|---|
| `action_id` | always | string | `ACT-00017` |
| `page_url` | always | string | `http://127.0.0.1:45451/landing?via=http-redirect&auto=1` |
| `source_id` | always | string | `page.preload` |
| `stripped_fields` | always | array |  |
| `tab_id` | always | string | `TAB-001-9aw8` |
| `window_id` | always | string | `WIN-main` |

## `netlog-complete`

1 observed

| Field | Presence | Type | Example |
|---|---|---|---|
| `artifact_id` | always | string | `CASE-20261105043032-42fd70-A000044` |
| `capture_mode` | always | string | `everything` |
| `sha256` | always | string | `b184ab8b873d86ea3539ee8a010e9cce07c05235fadd3dfa935e2313c5db` |
| `size` | always | number | `478843` |

## `netlog-start`

1 observed

| Field | Presence | Type | Example |
|---|---|---|---|
| `capture_mode` | always | string | `everything` |
| `path` | always | string | `netlog.json` |

## `network-complete`

17 observed · source: cdp.network

| Field | Presence | Type | Example |
|---|---|---|---|
| `encoded_data_length` | always | number | `218` |
| `page_url` | always | string | `http://127.0.0.1:45451/landing?via=http-redirect&auto=1` |
| `request_id` | always | string | `19133.2` |
| `source_id` | always | string | `cdp.network` |
| `tab_id` | always | string | `TAB-001-9aw8` |
| `target_id` | always | string | `2` |
| `target_session_id` | always | null/string | `C745CD57B0A4538544E85D638405E829` |
| `target_type` | always | string | `page` |
| `target_url` | 18% | string | `http://127.0.0.1:45451/sw.js` |
| `timestamp_browser` | always | number | `5408.594541` |
| `window_id` | always | string | `WIN-main` |

## `network-request`

18 observed · source: cdp.network

| Field | Presence | Type | Example |
|---|---|---|---|
| `frame_id` | 94% | string | `3364677532151C284DD09D82808A9AE9` |
| `has_post_data` | always | boolean | `false` |
| `initiator` | always | object |  |
| `is_same_site` | 94% | boolean | `true` |
| `loader_id` | always | string | `AB309339BFFAC60AC345F745FED7E481` |
| `method` | always | string | `GET` |
| `page_url` | always | string | `about:blank` |
| `post_data` | 11% | string | `{"jsonrpc":"2.0","id":9,"method":"eth_sendTransaction","para` |
| `post_data_entries` | 11% | number | `1` |
| `post_data_base64` | when the text form of the body is not its bytes read as UTF-8 | string (base64) | `5HU1QJoPRsvM5Jxxbp+nJU+c` |
| `post_data_base64_source` | with `post_data_base64` | string | `Network.requestWillBeSent postDataEntries (the text form is not the bytes read as UTF-8)` |
| `post_data_base64_truncated` | with `post_data_base64` | boolean | `false` |
| `post_data_truncated` | always | boolean | `false` |
| `redirect_has_extra_info` | always | boolean | `false` |
| `redirect_response` | 6% | object |  |
| `referrer_policy` | always | string | `strict-origin-when-cross-origin` |
| `request_headers` | always | object |  |
| `request_id` | always | string | `AB309339BFFAC60AC345F745FED7E481` |
| `resource_type` | always | string | `Document` |
| `source_id` | always | string | `cdp.network` |
| `tab_id` | always | string | `TAB-001-9aw8` |
| `target_id` | always | string | `2` |
| `target_session_id` | always | null/string | `C745CD57B0A4538544E85D638405E829` |
| `target_type` | always | string | `page` |
| `target_url` | 11% | string | `http://127.0.0.1:45451/sw.js` |
| `timestamp_browser` | always | number | `5408.578244` |
| `upload_body_status` | always | string | `no-request-body-observed` |
| `url` | always | string | `http://127.0.0.1:45451/start` |
| `wall_time` | always | number | `1793853032.561736` |
| `window_id` | always | string | `WIN-main` |

## `network-response`

16 observed · source: cdp.network

| Field | Presence | Type | Example |
|---|---|---|---|
| `address_space` | always | string | `loopback` |
| `encoded_data_length` | always | number | `165` |
| `frame_id` | always | string | `3364677532151C284DD09D82808A9AE9` |
| `from_disk_cache` | always | boolean | `false` |
| `from_prefetch_cache` | always | boolean | `false` |
| `from_service_worker` | always | boolean | `false` |
| `loader_id` | always | string | `AB309339BFFAC60AC345F745FED7E481` |
| `mime_type` | always | string | `text/html` |
| `page_url` | always | string | `about:blank` |
| `protocol` | always | string | `http/1.1` |
| `remote_ip` | always | string | `127.0.0.1` |
| `remote_port` | always | number | `45451` |
| `request_id` | always | string | `AB309339BFFAC60AC345F745FED7E481` |
| `response_headers` | always | object |  |
| `security_state` | always | string | `secure` |
| `source_id` | always | string | `cdp.network` |
| `status` | always | number | `200` |
| `status_text` | always | string | `OK` |
| `tab_id` | always | string | `TAB-001-9aw8` |
| `target_id` | always | string | `2` |
| `target_session_id` | always | null/string | `19F182C9A378848F675E86EFA1041563` |
| `target_type` | always | string | `page` |
| `target_url` | 6% | string |  |
| `timestamp_browser` | always | number | `5408.587182` |
| `timing` | always | object |  |
| `url` | always | string | `http://127.0.0.1:45451/landing?via=http-redirect&auto=1` |
| `window_id` | always | string | `WIN-main` |

## `page-exception`

1 observed · source: cdp.console

| Field | Presence | Type | Example |
|---|---|---|---|
| `column_number` | always | number | `539` |
| `exception` | always | object |  |
| `line_number` | always | number | `0` |
| `page_url` | always | string | `http://127.0.0.1:45451/framed?inner=http%3A%2F%2F127.0.0.2%3` |
| `source_id` | always | string | `cdp.console` |
| `tab_id` | always | string | `TAB-001-9aw8` |
| `target_id` | always | string | `DE06B7F7B2EBCF64FB0766E119F12D1C` |
| `target_session_id` | always | string | `19F182C9A378848F675E86EFA1041563` |
| `target_type` | always | string | `iframe` |
| `target_url` | always | string |  |
| `text` | always | string | `Uncaught (in promise)` |
| `timestamp_browser` | always | number | `1793853049323.31` |
| `url` | always | string | `http://127.0.0.2:32859/inner` |
| `window_id` | always | string | `WIN-main` |

## `page-load`

17 observed · source: page.preload

| Field | Presence | Type | Example |
|---|---|---|---|
| `elapsed_ms` | always | number | `12` |
| `frame` | always | string | `top` |
| `frame_url` | 6% | string | `http://127.0.0.2:32859/inner` |
| `origin` | always | string | `null` |
| `page_url` | always | string | `about:blank` |
| `ready_state` | always | string | `complete` |
| `source_id` | always | string | `page.preload` |
| `stripped_fields` | always | array |  |
| `tab_id` | always | string | `TAB-001-9aw8` |
| `title` | always | string | `Landing fixture` |
| `visibility` | always | string | `visible` |
| `window_id` | always | string | `WIN-main` |

## `page-load-start`

10 observed

| Field | Presence | Type | Example |
|---|---|---|---|
| `page_url` | always | string | `about:blank` |
| `tab_id` | always | string | `TAB-001-9aw8` |
| `window_id` | always | string | `WIN-main` |

## `page-load-stop`

10 observed

| Field | Presence | Type | Example |
|---|---|---|---|
| `page_url` | always | string | `http://127.0.0.1:45451/landing?via=http-redirect&auto=1` |
| `tab_id` | always | string | `TAB-001-9aw8` |
| `window_id` | always | string | `WIN-main` |

## `page-navigation`

11 observed · source: cdp.page

| Field | Presence | Type | Example |
|---|---|---|---|
| `frame_id` | always | string | `3364677532151C284DD09D82808A9AE9` |
| `mime_type` | always | string | `text/html` |
| `name` | 9% | string | `9D57A86BA97B745953CA8BDA83A3B721` |
| `navigation_type` | always | string | `Navigation` |
| `page_url` | always | string | `about:blank` |
| `parent_frame_id` | 9% | string | `3364677532151C284DD09D82808A9AE9` |
| `reason` | always | string | `navigation` |
| `security_origin` | always | string | `http://127.0.0.1:45451` |
| `source_id` | always | string | `cdp.page` |
| `tab_id` | always | string | `TAB-001-9aw8` |
| `target_id` | always | string | `2` |
| `target_session_id` | always | null |  |
| `target_type` | always | string | `page` |
| `url` | always | string | `http://127.0.0.1:45451/landing?via=http-redirect&auto=1` |
| `window_id` | always | string | `WIN-main` |

## `page-preload-ready`

17 observed · source: page.preload

| Field | Presence | Type | Example |
|---|---|---|---|
| `elapsed_ms` | always | number | `10` |
| `frame` | always | string | `top` |
| `frame_url` | 6% | string | `http://127.0.0.2:32859/inner` |
| `origin` | always | string | `null` |
| `page_url` | always | string | `about:blank` |
| `ready_state` | always | string | `loading` |
| `source_id` | always | string | `page.preload` |
| `stripped_fields` | always | array |  |
| `tab_id` | always | string | `TAB-001-9aw8` |
| `title` | always | string |  |
| `visibility` | always | string | `visible` |
| `window_id` | always | string | `WIN-main` |

## `page-title`

9 observed

| Field | Presence | Type | Example |
|---|---|---|---|
| `page_url` | always | string | `http://127.0.0.1:45451/landing?via=http-redirect&auto=1` |
| `tab_id` | always | string | `TAB-001-9aw8` |
| `title` | always | string | `Landing fixture` |
| `window_id` | always | string | `WIN-main` |

## `page-window-open`

5 observed · source: cdp.page

| Field | Presence | Type | Example |
|---|---|---|---|
| `page_url` | always | string | `http://127.0.0.1:45451/landing?via=http-redirect&auto=1` |
| `source_id` | always | string | `cdp.page` |
| `tab_id` | always | string | `TAB-001-9aw8` |
| `target_id` | always | string | `2` |
| `target_session_id` | always | null |  |
| `target_type` | always | string | `page` |
| `url` | always | string | `http://127.0.0.1:45451/popup` |
| `user_gesture` | always | boolean | `false` |
| `window_features` | always | array |  |
| `window_id` | always | string | `WIN-main` |
| `window_name` | always | string | `_blank` |

## `passkey-authenticator-ready`

9 observed

| Field | Presence | Type | Example |
|---|---|---|---|
| `authenticator_id` | always | string | `8699de7f-7273-4ad6-ba03-8301622dd779` |
| `kind` | always | string | `virtual-ctap2-internal` |
| `note` | always | string | `a recorder-owned virtual authenticator answers passkey cerem` |
| `tab_id` | always | string | `TAB-001-9aw8` |
| `target` | always | string | `page` |
| `target_session_id` | always | null/string | `19F182C9A378848F675E86EFA1041563` |
| `window_id` | always | string | `WIN-main` |

## `passkey-credential-asserted`

1 observed · source: cdp.network

| Field | Presence | Type | Example |
|---|---|---|---|
| `authenticator_id` | always | string | `e0f40f8e-5ce0-4537-a50a-875c3d4c5f2e` |
| `backup_eligibility` | always | boolean | `true` |
| `backup_state` | always | boolean | `true` |
| `credential_id_b64` | always | string | `fsrKb4TwvPWRQFq0u1QOSv6+28N84oD7nhlWwH6BWtg=` |
| `note` | always | string | `minted by the recorder-owned virtual authenticator; the priv` |
| `page_url` | always | string | `http://localhost:45451/passkey` |
| `resident` | always | boolean | `true` |
| `rp_id` | always | string | `localhost` |
| `sign_count` | always | number | `2` |
| `simulated` | always | string | `virtual-authenticator` |
| `source_id` | always | string | `cdp.network` |
| `tab_id` | always | string | `TAB-001-9aw8` |
| `target_id` | always | string | `2` |
| `target_session_id` | always | null |  |
| `target_type` | always | string | `page` |
| `user_display_name` | always | string | `Victim` |
| `user_handle_b64` | always | string | `mvcYl7hNxoQdlfn7Tl0dkg==` |
| `user_name` | always | string | `victim@example.test` |
| `window_id` | always | string | `WIN-main` |

## `passkey-credential-created`

1 observed · source: cdp.network

| Field | Presence | Type | Example |
|---|---|---|---|
| `authenticator_id` | always | string | `e0f40f8e-5ce0-4537-a50a-875c3d4c5f2e` |
| `backup_eligibility` | always | boolean | `true` |
| `backup_state` | always | boolean | `true` |
| `credential_id_b64` | always | string | `fsrKb4TwvPWRQFq0u1QOSv6+28N84oD7nhlWwH6BWtg=` |
| `note` | always | string | `minted by the recorder-owned virtual authenticator; the priv` |
| `page_url` | always | string | `http://localhost:45451/passkey` |
| `resident` | always | boolean | `true` |
| `rp_id` | always | string | `localhost` |
| `sign_count` | always | number | `1` |
| `simulated` | always | string | `virtual-authenticator` |
| `source_id` | always | string | `cdp.network` |
| `tab_id` | always | string | `TAB-001-9aw8` |
| `target_id` | always | string | `2` |
| `target_session_id` | always | null |  |
| `target_type` | always | string | `page` |
| `user_display_name` | always | string | `Victim` |
| `user_handle_b64` | always | string | `mvcYl7hNxoQdlfn7Tl0dkg==` |
| `user_name` | always | string | `victim@example.test` |
| `window_id` | always | string | `WIN-main` |

## `passkey-credentials-restored`

1 observed

| Field | Presence | Type | Example |
|---|---|---|---|
| `known` | always | number | `1` |
| `restored` | always | number | `1` |
| `tab_id` | always | string | `TAB-001-9aw8` |
| `target` | always | string | `page-navigation` |
| `target_session_id` | always | null |  |
| `window_id` | always | string | `WIN-main` |

## `permission-check`

156 observed

| Field | Presence | Type | Example |
|---|---|---|---|
| `coalesced` | always | boolean | `true` |
| `details` | always | object |  |
| `grant` | 7% | string | `allowed-for-origin` |
| `note` | always | string | `first check for this tab/origin/permission/result; repeat co` |
| `origin` | always | string | `about:blank` |
| `origin_source` | always | string | `tab-url` |
| `page_url` | always | string | `about:blank` |
| `permission` | always | string | `media` |
| `result` | always | boolean | `false` |
| `tab_id` | always | string | `unknown` |
| `window_id` | always | null/string | `WIN-main` |

## `permission-check-summary`

1 observed

| Field | Presence | Type | Example |
|---|---|---|---|
| `checks` | always | array |  |
| `distinct` | always | number | `156` |
| `grants` | always | array |  |
| `policy_mode` | always | string | `ask` |
| `total` | always | number | `499` |

## `permission-prompt`

4 observed

| Field | Presence | Type | Example |
|---|---|---|---|
| `details` | always | object |  |
| `origin` | always | string | `http://127.0.0.1:45451` |
| `page_url` | always | string | `http://127.0.0.1:45451/landing?via=http-redirect&auto=1` |
| `permission` | always | string | `notifications` |
| `prompt_id` | always | string | `PERM-0001` |
| `tab_id` | always | string | `TAB-001-9aw8` |
| `timeout_ms` | always | number | `60000` |
| `window_id` | always | string | `WIN-main` |

## `permission-request`

4 observed

| Field | Presence | Type | Example |
|---|---|---|---|
| `decided_by` | always | string | `analyst` |
| `decision` | always | string | `allowed-for-origin` |
| `decision_latency_ms` | always | number | `40` |
| `details` | always | object |  |
| `origin` | always | string | `http://127.0.0.1:45451` |
| `page_url` | always | string | `http://127.0.0.1:45451/landing?via=http-redirect&auto=1` |
| `permission` | always | string | `notifications` |
| `policy_mode` | always | string | `ask` |
| `prompt_event_id` | always | string | `CASE-20261105043032-42fd70-E000181` |
| `prompt_id` | always | string | `PERM-0001` |
| `simulated` | 50% | object |  |
| `tab_id` | always | string | `TAB-001-9aw8` |
| `window_id` | always | string | `WIN-main` |

## `pointerdown`

1 observed · source: page.preload

| Field | Presence | Type | Example |
|---|---|---|---|
| `action_id` | always | string | `ACT-00007` |
| `button` | always | number | `2` |
| `elapsed_ms` | always | number | `10591` |
| `frame` | always | string | `top` |
| `is_trusted` | always | boolean | `true` |
| `modifiers` | always | object |  |
| `origin` | always | string | `http://127.0.0.1:45451` |
| `page_url` | always | string | `http://127.0.0.1:45451/landing?via=http-redirect&auto=1` |
| `ready_state` | always | string | `complete` |
| `source_id` | always | string | `page.preload` |
| `stripped_fields` | always | array |  |
| `tab_id` | always | string | `TAB-001-9aw8` |
| `target` | always | object |  |
| `title` | always | string | `Landing fixture` |
| `visibility` | always | string | `visible` |
| `window_id` | always | string | `WIN-main` |
| `x` | always | number | `674` |
| `y` | always | number | `195` |

## `pointerup`

1 observed · source: page.preload

| Field | Presence | Type | Example |
|---|---|---|---|
| `action_id` | always | string | `ACT-00011` |
| `button` | always | number | `2` |
| `elapsed_ms` | always | number | `10592` |
| `frame` | always | string | `top` |
| `is_trusted` | always | boolean | `true` |
| `modifiers` | always | object |  |
| `origin` | always | string | `http://127.0.0.1:45451` |
| `page_url` | always | string | `http://127.0.0.1:45451/landing?via=http-redirect&auto=1` |
| `ready_state` | always | string | `complete` |
| `source_id` | always | string | `page.preload` |
| `stripped_fields` | always | array |  |
| `tab_id` | always | string | `TAB-001-9aw8` |
| `target` | always | object |  |
| `title` | always | string | `Landing fixture` |
| `visibility` | always | string | `visible` |
| `window_id` | always | string | `WIN-main` |
| `x` | always | number | `674` |
| `y` | always | number | `195` |

## `popup-bound`

6 observed

| Field | Presence | Type | Example |
|---|---|---|---|
| `destination_tab_id` | always | string | `TAB-002-nnqj` |
| `destination_window_id` | always | string | `WIN-main` |
| `opener_tab_id` | always | string | `TAB-001-9aw8` |
| `popup_id` | always | string | `POP-d8d33900` |
| `relation_confidence` | always | string | `unknown` |
| `routing` | always | string | `recorder-tab` |
| `tab_id` | always | string | `TAB-002-nnqj` |
| `trigger_action_id` | always | null/string | `ACT-00015` |
| `window_id` | always | string | `WIN-main` |

## `popup-load`

5 observed

| Field | Presence | Type | Example |
|---|---|---|---|
| `popup_id` | always | string | `POP-d8d33900` |
| `tab_id` | always | string | `TAB-002-nnqj` |
| `url` | always | string | `http://127.0.0.1:45451/popup` |
| `window_id` | always | string | `WIN-main` |
| `with_post_body` | always | boolean | `false` |
| `with_referrer` | always | boolean | `true` |

## `popup-navigated`

6 observed

| Field | Presence | Type | Example |
|---|---|---|---|
| `page_url` | always | string | `http://127.0.0.1:45451/popup` |
| `popup_id` | always | string | `POP-d8d33900` |
| `tab_id` | always | string | `TAB-002-nnqj` |
| `url` | always | string | `http://127.0.0.1:45451/popup` |
| `window_id` | always | string | `WIN-main` |

## `popup-request`

6 observed

| Field | Presence | Type | Example |
|---|---|---|---|
| `disposition` | always | string | `foreground-tab` |
| `frame_name` | always | string | `evidence_window` |
| `opener_state` | always | string | `live` |
| `opener_tab_id` | always | string | `TAB-001-9aw8` |
| `opener_window_id` | always | string | `WIN-main` |
| `origin` | always | string | `page` |
| `popup_id` | always | string | `POP-d8d33900` |
| `popup_url` | always | string | `http://127.0.0.1:45451/popup` |
| `post_body_content_type` | always | null/string | `application/x-www-form-urlencoded` |
| `post_body_present` | always | boolean | `false` |
| `post_body_size` | always | number | `0` |
| `referrer` | always | string | `http://127.0.0.1:45451/landing?via=http-redirect&auto=1` |
| `referrer_policy` | always | string | `strict-origin-when-cross-origin` |
| `relation_confidence` | always | string | `unknown` |
| `relation_evidence` | always | string | `no-recorded-interaction` |
| `reused_tab_id` | always | null/string | `TAB-004-ls84` |
| `routing` | always | string | `recorder-tab` |
| `tab_id` | always | string | `TAB-001-9aw8` |
| `trigger_action_id` | always | null/string | `ACT-00015` |
| `user_gesture` | always | null/boolean | `true` |
| `window_id` | always | string | `WIN-main` |
| `window_opener_preserved` | always | boolean | `false` |

## `popup-window-created`

1 observed

| Field | Presence | Type | Example |
|---|---|---|---|
| `opener_tab_id` | always | string | `TAB-001-9aw8` |
| `opener_window_id` | always | string | `WIN-main` |
| `popup_id` | always | string | `POP-dc6fa8a4` |
| `tab_id` | always | string | `TAB-001-9aw8` |
| `window_id` | always | string | `WIN-popup-002` |

## `protocol-message`

1 observed · source: decoder.jsonrpc

| Field | Presence | Type | Example |
|---|---|---|---|
| `chain_family` | always | string | `ethereum-json-rpc` |
| `decoder` | always | string | `json-rpc-best-effort` |
| `decoder_version` | always | string | `1.0.0` |
| `derived` | always | boolean | `true` |
| `direction` | always | string | `request` |
| `frame_id` | always | string | `3364677532151C284DD09D82808A9AE9` |
| `jsonrpc_version` | always | string | `2.0` |
| `loader_id` | always | string | `AB309339BFFAC60AC345F745FED7E481` |
| `message_id` | always | string | `9` |
| `message_kind` | always | string | `request` |
| `method` | always | string | `eth_sendTransaction` |
| `page_url` | always | string | `http://127.0.0.1:45451/landing?via=http-redirect&auto=1` |
| `params` | always | object |  |
| `protocol` | always | string | `json-rpc` |
| `raw_event_id` | always | string | `CASE-20261105043032-42fd70-E000201` |
| `request_id` | always | string | `19133.5` |
| `sensitive_method` | always | boolean | `true` |
| `source_id` | always | string | `decoder.jsonrpc` |
| `tab_id` | always | string | `TAB-001-9aw8` |
| `target_id` | always | string | `2` |
| `target_session_id` | always | null |  |
| `target_type` | always | string | `page` |
| `timestamp_browser` | always | number | `5409.614124` |
| `transaction` | always | object |  |
| `transport` | always | string | `http` |
| `url` | always | string | `http://127.0.0.1:45451/rpc` |
| `versioned` | always | boolean | `true` |
| `window_id` | always | string | `WIN-main` |

## `related-frame-instrumented`

1 observed

| Field | Presence | Type | Example |
|---|---|---|---|
| `note` | always | string | `out-of-process iframe: network, console and main-world hooks` |
| `tab_id` | always | string | `TAB-001-9aw8` |
| `target_id` | always | string | `DE06B7F7B2EBCF64FB0766E119F12D1C` |
| `target_session_id` | always | string | `19F182C9A378848F675E86EFA1041563` |
| `target_url` | always | string |  |
| `window_id` | always | string | `WIN-main` |

## `related-target-attached`

3 observed

| Field | Presence | Type | Example |
|---|---|---|---|
| `tab_id` | always | string | `TAB-001-9aw8` |
| `target_id` | always | string | `918C575ED5209DC838A2159B36A4AE22` |
| `target_session_id` | always | string | `C745CD57B0A4538544E85D638405E829` |
| `target_type` | always | string | `service_worker` |
| `target_url` | always | string | `http://127.0.0.1:45451/sw.js` |
| `window_id` | always | string | `WIN-main` |

## `related-target-attaching`

3 observed

| Field | Presence | Type | Example |
|---|---|---|---|
| `tab_id` | always | string | `TAB-001-9aw8` |
| `target_id` | always | string | `918C575ED5209DC838A2159B36A4AE22` |
| `target_session_id` | always | string | `C745CD57B0A4538544E85D638405E829` |
| `target_type` | always | string | `service_worker` |
| `target_url` | always | string | `http://127.0.0.1:45451/sw.js` |
| `window_id` | always | string | `WIN-main` |

## `related-target-detached`

2 observed

| Field | Presence | Type | Example |
|---|---|---|---|
| `tab_id` | always | string | `TAB-001-9aw8` |
| `target_id` | always | string | `DE06B7F7B2EBCF64FB0766E119F12D1C` |
| `target_session_id` | always | string | `19F182C9A378848F675E86EFA1041563` |
| `window_id` | always | string | `WIN-main` |

## `related-target-shared`

5 observed

| Field | Presence | Type | Example |
|---|---|---|---|
| `instrumented_by_tab` | always | string | `TAB-001-9aw8` |
| `note` | always | string | `worker already instrumented through another tab; events are ` |
| `tab_id` | always | string | `TAB-002-nnqj` |
| `target_id` | always | string | `918C575ED5209DC838A2159B36A4AE22` |
| `target_session_id` | always | string | `0B1B56D78612AF1C28B3579D8E1315E0` |
| `target_type` | always | string | `service_worker` |
| `target_url` | always | string | `http://127.0.0.1:45451/sw.js` |
| `window_id` | always | string | `WIN-main` |

## `response-body-captured`

13 observed · source: cdp.network

| Field | Presence | Type | Example |
|---|---|---|---|
| `artifact_id` | always | string | `CASE-20261105043032-42fd70-A000001` |
| `body_status` | always | string | `captured` |
| `byte_length` | always | number | `70` |
| `encoding` | always | string | `base64-decoded` |
| `page_url` | always | string | `http://127.0.0.1:45451/landing?via=http-redirect&auto=1` |
| `request_id` | always | string | `19133.2` |
| `sha256` | always | string | `6b7fa434f92a8b80aab02d9bf1a12e49ffcae424e4013a1c4f68b67e3d2b` |
| `source_id` | always | string | `cdp.network` |
| `tab_id` | always | string | `TAB-001-9aw8` |
| `target_id` | always | string | `2` |
| `target_session_id` | always | null/string | `19F182C9A378848F675E86EFA1041563` |
| `target_type` | always | string | `page` |
| `target_url` | 8% | string |  |
| `window_id` | always | string | `WIN-main` |

## `response-body-unavailable`

2 observed · source: cdp.network

| Field | Presence | Type | Example |
|---|---|---|---|
| `body_status` | always | string | `unavailable` |
| `page_url` | always | string | `http://localhost:45451/passkey` |
| `reason` | always | string | `CDP-body-read-failed-or-buffer-evicted` |
| `request_id` | always | string | `E9E1A5F6DC21706A5CDB67C198819E5F` |
| `source_id` | always | string | `cdp.network` |
| `tab_id` | always | string | `TAB-001-9aw8` |
| `target_id` | always | string | `2` |
| `target_session_id` | always | null |  |
| `target_type` | always | string | `page` |
| `url` | always | string | `http://localhost:45451/passkey` |
| `window_id` | always | string | `WIN-main` |

## `screenshot`

9 observed

| Field | Presence | Type | Example |
|---|---|---|---|
| `artifact_id` | always | string | `CASE-20261105043032-42fd70-A000004` |
| `page_url` | always | string | `http://127.0.0.1:45451/landing?via=http-redirect&auto=1` |
| `reason` | always | string | `load` |
| `scope` | always | string | `tab-viewport` |
| `sha256` | always | string | `84ad84fd27597c5adecd31c2a2f1e0f46c80514f189945864b381363797a` |
| `size` | always | number | `37462` |
| `tab_id` | always | string | `TAB-001-9aw8` |
| `window_id` | always | string | `WIN-main` |

## `screenshot-unavailable`

12 observed

| Field | Presence | Type | Example |
|---|---|---|---|
| `page_url` | always | string | `http://127.0.0.1:45451/landing?via=http-redirect&auto=1` |
| `reason` | always | string | `click` |
| `tab_id` | always | string | `TAB-001-9aw8` |
| `timeout_ms` | always | number | `4000` |
| `window_id` | always | string | `WIN-main` |

## `scroll`

17 observed · source: page.preload

| Field | Presence | Type | Example |
|---|---|---|---|
| `elapsed_ms` | always | number | `13` |
| `frame` | always | string | `top` |
| `frame_url` | 6% | string | `http://127.0.0.2:32859/inner` |
| `height` | always | number | `818` |
| `origin` | always | string | `null` |
| `page_url` | always | string | `about:blank` |
| `ready_state` | always | string | `complete` |
| `scroll_height` | always | number | `818` |
| `scroll_width` | always | number | `1180` |
| `source_id` | always | string | `page.preload` |
| `stripped_fields` | always | array |  |
| `tab_id` | always | string | `TAB-001-9aw8` |
| `title` | always | string | `Landing fixture` |
| `visibility` | always | string | `visible` |
| `width` | always | number | `1180` |
| `window_id` | always | string | `WIN-main` |
| `x` | always | number | `0` |
| `y` | always | number | `0` |

## `service-worker-event`

6 observed · source: worker.hooks

| Field | Presence | Type | Example |
|---|---|---|---|
| `actions` | 33% | array |  |
| `body` | 33% | string | `worker-side showNotification http://evil.example/worker` |
| `data` | 67% | string | `{"via":"worker"}` |
| `hooks` | in hooks-installed () | object | `{"showNotification":"wrapped","openWindow":"wrapped","toString":"masked","push":"listening"}` |
| `icon` | 33% | string |  |
| `image` | 33% | string |  |
| `origin` | 33% | string | `http://127.0.0.1:45451` |
| `page_url` | always | string | `http://127.0.0.1:45451/landing?via=http-redirect&auto=1` |
| `require_interaction` | 33% | boolean | `false` |
| `scope` | 67% | string | `http://127.0.0.1:45451/` |
| `silent` | 33% | boolean | `false` |
| `source_id` | always | string | `worker.hooks` |
| `tab_id` | always | string | `TAB-001-9aw8` |
| `tag` | 33% | string |  |
| `target_id` | always | string | `918C575ED5209DC838A2159B36A4AE22` |
| `target_session_id` | always | string | `C745CD57B0A4538544E85D638405E829` |
| `target_type` | always | string | `service_worker` |
| `target_url` | always | string | `http://127.0.0.1:45451/sw.js` |
| `title` | 33% | string | `From service worker` |
| `urls` | 33% | array |  |
| `via` | 33% | string | `service-worker showNotification` |
| `window_id` | always | string | `WIN-main` |
| `worker_event` | always | string | `hooks-installed` |

## `session-finish`

1 observed

| Field | Presence | Type | Example |
|---|---|---|---|
| `action_count` | always | number | `18` |
| `open_tabs` | always | number | `6` |
| `open_windows` | always | number | `2` |

## `session-finish-requested`

1 observed

| Field | Presence | Type | Example |
|---|---|---|---|
| `open_tabs` | always | number | `6` |
| `open_windows` | always | number | `2` |

## `session-sealing`

1 observed

| Field | Presence | Type | Example |
|---|---|---|---|
| `artifact_count` | always | number | `44` |
| `event_count_before_seal` | always | number | `845` |
| `video_track_count` | always | number | `2` |

## `session-start`

1 observed

| Field | Presence | Type | Example |
|---|---|---|---|
| `mode` | always | string | `full` |
| `original_url` | always | string | `http://127.0.0.1:45451/start` |
| `partition` | always | string | `fwr-CASE-20261105043032-42fd70` |
| `profile_id` | always | string | `win11-edge-desktop` |
| `runtime` | always | object |  |

## `simulation-policy`

1 observed

| Field | Presence | Type | Example |
|---|---|---|---|
| `device_name` | always | string | `FWR Sim Device` |
| `geolocation` | always | object |  |
| `locale` | always | string | `en-US` |
| `media_devices` | always | string | `synthetic-test-devices` |
| `nearby_devices` | always | string | `simulate` |
| `nearby_devices_note` | always | string | `Bluetooth/USB/HID/Serial/NFC requests receive a simulated de` |
| `note` | always | string | `simulated values are what the page observes when a permissio` |
| `passkeys` | always | string | `simulate` |
| `passkeys_note` | always | string | `a recorder-owned virtual authenticator (CDP WebAuthn, CTAP2 ` |
| `timezone` | always | string | `UTC` |
| `user_agent_emulated` | always | boolean | `true` |
| `viewport` | always | object |  |

## `submit`

1 observed · source: page.preload

| Field | Presence | Type | Example |
|---|---|---|---|
| `action_id` | always | string | `ACT-00018` |
| `elapsed_ms` | always | number | `12930` |
| `field` | always | object |  |
| `frame` | always | string | `top` |
| `is_trusted` | always | boolean | `true` |
| `modifiers` | always | object |  |
| `origin` | always | string | `http://127.0.0.1:45451` |
| `page_url` | always | string | `http://127.0.0.1:45451/landing?via=http-redirect&auto=1` |
| `ready_state` | always | string | `complete` |
| `source_id` | always | string | `page.preload` |
| `stripped_fields` | always | array |  |
| `tab_id` | always | string | `TAB-001-9aw8` |
| `target` | always | object |  |
| `title` | always | string | `Landing fixture` |
| `visibility` | always | string | `visible` |
| `window_id` | always | string | `WIN-main` |

## `tab-activated`

2 observed

| Field | Presence | Type | Example |
|---|---|---|---|
| `note` | always | string | `visual recording follows the window; a hidden tab keeps its ` |
| `page_url` | always | string | `http://127.0.0.1:45451/landing?via=http-redirect&auto=1` |
| `tab_id` | always | string | `TAB-001-9aw8` |
| `window_id` | always | string | `WIN-main` |

## `tab-created`

6 observed · source: page.preload

| Field | Presence | Type | Example |
|---|---|---|---|
| `background` | always | boolean | `false` |
| `disposition` | always | string | `initial` |
| `frame_name` | 17% | string | `evidence_window` |
| `opener_tab_id` | always | null/string | `TAB-001-9aw8` |
| `page_url` | always | string |  |
| `popup` | always | boolean | `false` |
| `source_id` | always | string | `page.preload` |
| `stripped_fields` | always | array |  |
| `tab_id` | always | string | `TAB-001-9aw8` |
| `url` | always | string | `http://127.0.0.1:45451/start` |
| `window_id` | always | string | `WIN-main` |

## `tab-registered`

6 observed

| Field | Presence | Type | Example |
|---|---|---|---|
| `disposition` | always | string | `initial` |
| `instrumentation_ready` | always | boolean | `true` |
| `opener_tab_id` | always | null/string | `TAB-001-9aw8` |
| `popup_id` | 83% | string | `POP-d8d33900` |
| `tab_id` | always | string | `TAB-001-9aw8` |
| `url` | always | string | `about:blank` |
| `web_contents_id` | always | number | `2` |
| `window_id` | always | string | `WIN-main` |

## `video-frame-index`

2 observed

| Field | Presence | Type | Example |
|---|---|---|---|
| `artifact_id` | always | string | `CASE-20261105043032-42fd70-A000041` |
| `frame_count` | always | number | `246` |
| `indexed_frame_count` | always | number | `246` |
| `sha256` | always | string | `dab054bb724ba499dbb8e3e419fab13cd47c79bcad8002f0cdf63de69e64` |
| `size` | always | number | `12234` |
| `track_id` | always | string | `VT-001` |
| `window_id` | always | string | `WIN-main` |

## `video-track-start`

2 observed

| Field | Presence | Type | Example |
|---|---|---|---|
| `audio` | always | string | `disabled` |
| `codec` | always | string | `vp9` |
| `container` | always | string | `webm` |
| `height` | always | number | `980` |
| `requested_fps` | always | number | `10` |
| `source_kind` | always | string | `sampled-capture-page` |
| `track_id` | always | string | `VT-001` |
| `visual_scope` | always | string | `recorder-application-window` |
| `width` | always | number | `1500` |
| `window_id` | always | string | `WIN-main` |

## `video-track-stop`

2 observed

| Field | Presence | Type | Example |
|---|---|---|---|
| `artifact_id` | always | string | `CASE-20261105043032-42fd70-A000040` |
| `covered_ms` | always | number | `25272` |
| `dropped_frames` | always | number | `8` |
| `encoder_exit_code` | always | number | `0` |
| `encoder_flushed` | always | boolean | `true` |
| `frame_count` | always | number | `246` |
| `observed_fps` | always | number | `9.69` |
| `reason` | always | string | `finish` |
| `requested_fps` | always | number | `10` |
| `sha256` | always | string | `4625ba2da3830f25d8e320ff14b8fc73f7ea300eaa361881b0632ce382f6` |
| `size` | always | number | `1117103` |
| `status` | always | string | `partial` |
| `track_id` | always | string | `VT-001` |
| `window_id` | always | string | `WIN-main` |

## `visibility-change`

39 observed · source: page.preload

| Field | Presence | Type | Example |
|---|---|---|---|
| `elapsed_ms` | always | number | `12` |
| `frame` | always | string | `top` |
| `frame_url` | 3% | string | `http://127.0.0.2:32859/inner` |
| `origin` | always | string | `null` |
| `page_url` | always | string | `about:blank` |
| `ready_state` | always | string | `complete` |
| `source_id` | always | string | `page.preload` |
| `stripped_fields` | always | array |  |
| `tab_id` | always | string | `TAB-001-9aw8` |
| `title` | always | string | `Landing fixture` |
| `visibility` | always | string | `visible` |
| `window_id` | always | string | `WIN-main` |

## `websocket-closed`

1 observed · source: cdp.transport

| Field | Presence | Type | Example |
|---|---|---|---|
| `page_url` | always | string | `http://127.0.0.1:45451/landing?via=http-redirect&auto=1` |
| `request_id` | always | string | `19133.6` |
| `source_id` | always | string | `cdp.transport` |
| `tab_id` | always | string | `TAB-001-9aw8` |
| `target_id` | always | string | `2` |
| `target_session_id` | always | null |  |
| `target_type` | always | string | `page` |
| `timestamp_browser` | always | number | `5425.272782` |
| `url` | always | string | `ws://127.0.0.1:45451/ws` |
| `window_id` | always | string | `WIN-main` |

## `websocket-frame-received`

2 observed · source: cdp.transport

| Field | Presence | Type | Example |
|---|---|---|---|
| `mask` | always | boolean | `false` |
| `opcode` | always | number | `1` |
| `page_url` | always | string | `http://127.0.0.1:45451/landing?via=http-redirect&auto=1` |
| `payload` | always | string | `{"type":"fixture-ready"}` |
| `payload_encoding` | always | string | `utf8-text` |
| `payload_length` | always | number | `24` |
| `payload_truncated` | always | boolean | `false` |
| `request_id` | always | string | `19133.6` |
| `source_id` | always | string | `cdp.transport` |
| `tab_id` | always | string | `TAB-001-9aw8` |
| `target_id` | always | string | `2` |
| `target_session_id` | always | null |  |
| `target_type` | always | string | `page` |
| `timestamp_browser` | always | number | `5409.627725` |
| `url` | always | string | `ws://127.0.0.1:45451/ws` |
| `window_id` | always | string | `WIN-main` |

## `websocket-frame-sent`

1 observed · source: cdp.transport

| Field | Presence | Type | Example |
|---|---|---|---|
| `mask` | always | boolean | `true` |
| `opcode` | always | number | `1` |
| `page_url` | always | string | `http://127.0.0.1:45451/landing?via=http-redirect&auto=1` |
| `payload` | always | string | `{"type":"fixture","value":"hello"}` |
| `payload_encoding` | always | string | `utf8-text` |
| `payload_length` | always | number | `34` |
| `payload_truncated` | always | boolean | `false` |
| `request_id` | always | string | `19133.6` |
| `source_id` | always | string | `cdp.transport` |
| `tab_id` | always | string | `TAB-001-9aw8` |
| `target_id` | always | string | `2` |
| `target_session_id` | always | null |  |
| `target_type` | always | string | `page` |
| `timestamp_browser` | always | number | `5409.627331` |
| `url` | always | string | `ws://127.0.0.1:45451/ws` |
| `window_id` | always | string | `WIN-main` |

## `websocket-handshake-request`

1 observed · source: cdp.transport

| Field | Presence | Type | Example |
|---|---|---|---|
| `headers` | always | object |  |
| `page_url` | always | string | `http://127.0.0.1:45451/landing?via=http-redirect&auto=1` |
| `request_id` | always | string | `19133.6` |
| `source_id` | always | string | `cdp.transport` |
| `tab_id` | always | string | `TAB-001-9aw8` |
| `target_id` | always | string | `2` |
| `target_session_id` | always | null |  |
| `target_type` | always | string | `page` |
| `timestamp_browser` | always | number | `1793853033.609366` |
| `url` | always | string | `ws://127.0.0.1:45451/ws` |
| `window_id` | always | string | `WIN-main` |

## `websocket-handshake-response`

1 observed · source: cdp.transport

| Field | Presence | Type | Example |
|---|---|---|---|
| `headers` | always | object |  |
| `page_url` | always | string | `http://127.0.0.1:45451/landing?via=http-redirect&auto=1` |
| `request_id` | always | string | `19133.6` |
| `source_id` | always | string | `cdp.transport` |
| `status` | always | number | `101` |
| `tab_id` | always | string | `TAB-001-9aw8` |
| `target_id` | always | string | `2` |
| `target_session_id` | always | null |  |
| `target_type` | always | string | `page` |
| `timestamp_browser` | always | number | `5409.627139` |
| `url` | always | string | `ws://127.0.0.1:45451/ws` |
| `window_id` | always | string | `WIN-main` |

## `websocket-open`

1 observed · source: cdp.transport

| Field | Presence | Type | Example |
|---|---|---|---|
| `initiator` | always | object |  |
| `page_url` | always | string | `http://127.0.0.1:45451/landing?via=http-redirect&auto=1` |
| `request_id` | always | string | `19133.6` |
| `source_id` | always | string | `cdp.transport` |
| `tab_id` | always | string | `TAB-001-9aw8` |
| `target_id` | always | string | `2` |
| `target_session_id` | always | null |  |
| `target_type` | always | string | `page` |
| `url` | always | string | `ws://127.0.0.1:45451/ws` |
| `window_id` | always | string | `WIN-main` |

## `window-blur`

1 observed

| Field | Presence | Type | Example |
|---|---|---|---|
| `window_id` | always | string | `WIN-main` |

## `window-focus`

1 observed

| Field | Presence | Type | Example |
|---|---|---|---|
| `window_id` | always | string | `WIN-popup-002` |

## `window-registered`

2 observed

| Field | Presence | Type | Example |
|---|---|---|---|
| `height` | always | number | `980` |
| `native_window_id` | always | number | `1` |
| `opener_tab_id` | 50% | string | `TAB-001-9aw8` |
| `popup_id` | 50% | string | `POP-dc6fa8a4` |
| `title` | always | string | `Forensic Web Recorder` |
| `width` | always | number | `1500` |
| `window_id` | always | string | `WIN-main` |
| `window_kind` | always | string | `main` |

## `worker-hooks-installed`

2 observed

| Field | Presence | Type | Example |
|---|---|---|---|
| `before_worker_script` | always () | boolean | `true` |
| `execution_context_id` | when the hooks were evaluated in a context that was already running | number |  |
| `hooks` | when installed () | object | `{"toString":"masked","encrypt":"wrapped"}` |
| `note` | always | string | `the worker was paused once before its first script ran; the hooks were installed there and the pause was lifted` |
| `paused_before_script_url` | when before_worker_script is true | string | `http://127.0.0.1:45451/sw.js` |
| `result` | always | string | `installed` |
| `target_id` | always () | string | `918C575ED5209DC838A2159B36A4AE22` |
| `tab_id` | always | string | `TAB-001-9aw8` |
| `target_session_id` | always | string | `C745CD57B0A4538544E85D638405E829` |
| `target_type` | always | string | `service_worker` |
| `target_url` | always | string | `http://127.0.0.1:45451/sw.js` |
| `window_id` | always | string | `WIN-main` |

The service-worker hooks report through a DevTools binding whose random name they take off the worker global before any worker code runs; a held service worker is paused once before its first script (a one-time Debugger breakpoint), the hooks are installed there and Debugger is switched off again. `before_worker_script` is false when the hooks were evaluated in a worker that had already started (attached while running, or no pause within 3 s); the note says which. When the hooks do not install the record is `worker-hooks-error` with the same fields and a capture-health issue of `worker.hooks`.

Dedicated workers (Web Workers, including ones made from a blob) get hooks the same way: held at start, paused once before their first script, hooked there, then let go. Their hooks are the `Function.prototype.toString` mask and a wrapper on `crypto.subtle.encrypt`; service and shared workers get that wrapper too. The Runtime domain stays off in dedicated workers; the binding works without it. A worker's encrypt call is journaled as `web-crypto-encrypt` with `target_type`, `target_url`, `target_id`, `target_session_id` and `source_id` `worker.hooks`, and its `caller` names the worker's script; it is matched against what was typed on the tab exactly as a page call is.
