# The document of an app

A repository describes its web app in one document. [schema.json](schema.json) has its fields, [rules.json](rules.json) has the codes of issues with their level, parameters and sentence, and [categories.json](categories.json) has the categories in which people find an app. Both packages carry them. The [examples](vectors/documents.json) change one of four documents at some places and list every issue that must be found. `facts` has what the caller knows: classes of licences by their expression, texts that look like secrets, the texts that each regular expression finds, the rights that the product describes itself, and two flags. `target` and `environment` beside them name the place for which the document is judged. The [places](vectors/places.json) show documents with the changes for a place in them. The [sentences](vectors/sentences.json) show issues in English.

## The text

The document is written in YAML 1.2. Neither package reads text: a reader turns the text into a value, and the packages judge the value. So that every reader gives the same value, the [text examples](vectors/yaml.json) have a row for each rule below. The rules hold for a document of version 2 and newer, one with `spec.appSpecVersion` of 2 or more or with a statement that is not a version (see Versions). A reader takes the version from its own reading first. A document of version 1 keeps the reading it always had, so no document that works today is refused.

1. Only the core schema counts. `null`, `Null`, `NULL`, `~` and nothing are null. `true`, `True`, `TRUE`, `false`, `False` and `FALSE` are booleans. Whole numbers in decimal, `0x` and `0o` form and decimal fractions with an optional exponent are numbers. Everything else is text, also `yes`, `on`, `0b10`, `1_000` and a date. `-0` is 0. `<<` is a key like any other.
2. Anchors and aliases are allowed. An alias gives the value of its anchor.
3. A text that breaks a rule of this list is refused as a whole, with one code and one path. First the whole text is looked at: its size, then its line ends, its directives and its syntax. Then come the places, in the order of the text, and the first one counts. The path is a JSON pointer to the place, `""` for the whole text. For a key that is not text, or that has a tag or a broken escape, it is the block that holds the key.

| Code | When |
| --- | --- |
| `file_too_large` | The text has more than 262,144 bytes. |
| `yaml_syntax` | A carriage return without a line feed after it. A directive other than `%YAML 1.2`. More than one document. A tag, also `!!str` and `!`. An escape that gives one half of a surrogate pair; a whole pair is one character. An alias that stands inside its own anchor, or that names no anchor. Text that is no YAML. |
| `invalid_type` | A key that is not text, such as `1`, `true`, `~` or a block. A key in quotes is text. |
| `out_of_range` | A number that is not finite, or beyond 9,007,199,254,740,991 either way, whatever its form (`1e20` too). A place on a level above 128, the root being level 1. The 12 levels below `spec` are a rule of the document (Form, rule 6), not of the text. |
| `duplicate_key` | A key that a block has twice. The path names the second one. |
| `yaml_alias_limit` | More than 100 aliases in the text, or more than 10,000 nodes made by them. Each alias counts every node of the value that it stands for, the aliases in it included. A node is a block, a list or a value; keys do not count. The path names the alias that passes the limit. |

These codes are in [rules.json](rules.json) with their sentences, like every other.

A row has `id`, sometimes `note`, `text`, and one of `read` (the value), `refused` (`code` and `path`) or `levels`. `levels` stands for a value that is read but nests too deeply for a test to keep it as JSON; it has that many levels. A row with `size` has `@@PAD@@` once in its `text` and in its `read`: put as many `a` in its place as make the text that many bytes long in UTF-8.

## Form

1. The document is a block with the block `spec`. Only `kind`, `name`, `title` and `spec` are judged at the top.
2. Every block takes only the fields of the schema. A field that starts with `x-` is allowed everywhere below `spec` and is never judged, so nothing may act on it. This also holds where the fields are names: an environment or a language cannot have a name that starts with `x-`.
3. Types are strict. A whole number may be written with a point and a zero. A text is never read as a number or as `true`. Null is no value.
4. Lengths of texts are counted in Unicode characters.
5. The kind of a need is chosen by its `type`.
6. Blocks and lists below `spec` have at most 12 levels, `spec` being the first. If there are more, only the first block or list on level 13 is reported, in the order of the paths.

## Types

Both packages can give a document with types. They are written from the schema, see the [examples](vectors/read.json). After a change of the schema run `node tools/document-types.mjs --write`.

1. There is no result if a value does not fit the schema, or if the document has a newer version than the package. Every other mistake does not matter.
2. Fields that start with `x-` and other keys beside `kind`, `name`, `title`, `version` and `spec` are left out. Only the `body` of a call keeps all that it has.
3. What the document does not say is not there. An empty list is another thing than no list.
4. A whole number has no fraction: `3000.0` is `3000`. Where a list of words has a number, it is the word with these digits: `404` is `"404"`.

## Versions

`spec.appSpecVersion` is a whole number from 1 to 1000. Without it the document has version 1.

1. The fields that came with version 2 have `x-since: 2` in the schema. In a document of version 1 each of them gives `needs_spec_version_2`, and its content is not judged.
2. All fields of version 1 stay valid in version 2.
3. A document with a version above 2 gives `newer_version_not_effective`. It is judged by version 2, and a field that version 2 does not know is a warning.
4. If the statement is not a version, the document is judged by version 2.

## Issues

| Code | Meaning |
| --- | --- |
| `required` | A field is missing. The path names the missing field. |
| `invalid_type` | The value has another type. |
| `invalid_enum` | The value is none of those that are allowed. If it is a number and the same number is allowed as a text, `fix` has the text. |
| `out_of_range` | A number, the length of a text or of a list, or the depth is too small or too large. `depth` is there only for nesting and tells the level of the block. |
| `pattern` | A text does not have its form. |
| `path_outside_repository` | A path in the repository leaves it, starts with a slash or a drive letter (`C:`), has a backslash or a control character (U+0000 to U+001F, U+007F to U+009F), or leads into the folder of Git: a part is `.git`, or its short name `git~1`, in any letter case, followed by any number of blanks and dots, and then by the end of the part or a colon. |
| `unknown_field` | The block does not have this field. `closest` names the field that is written most alike. |
| `unknown_field_newer_version` | The same in a document with a newer version, as a warning. |
| `override_not_allowed` | A target or an environment cannot change this field. |
| `needs_spec_version_2` | A field of version 2 in a document of version 1. |
| `newer_version_not_effective` | The document has a version that this reader does not know. |

The codes of the rules below belong here too. An issue never repeats a value of the document. It may name a field.

A text that is too short or too long gives only `out_of_range`. Entries of a list beyond its limit are judged too.

`closest` is the field with the smallest edit distance, where a letter that is added, left out or changed counts one. Upper and lower case of ASCII letters are the same. At most a third of the letters of the field, rounded up, may differ. Of several the first one in the order of the characters counts. Only the first 200 issues of the sorted list can have `closest`.

Issues are sorted by level (`error`, `warning`, `info`), then by path, then by code. Paths are compared step by step. An empty step comes first, then a step that has only digits, and of two such steps the shorter one comes first, then the one with the smaller number. Everything else is compared by its characters. A shorter path comes first.

## Rules between fields

These rules hold in both versions, those of the next section only in version 2. They judge the document as it stands, or as it is for one [place](#places). A value that already has an issue is unknown to them: no rule reports it again or guesses what was meant. Some rules need a fact from the caller and are silent without it.

| Code | Found when |
| --- | --- |
| `web_component_needs_port`, `worker_port_forbidden` | A component with the role `web` has no `port`, or one with the role `worker` has one. |
| `worker_probe_without_port` | A probe of a `worker` without a port uses `tcp`. |
| `strategy_requires_components`, `components_require_strategy` | `build.strategy` is there and is not `none`, but there is no component, or the other way round. Only for an app that runs as containers: `runtime.form` is `container` or is not there. |
| `primary_component_invalid` | `domains.primaryComponent` is not a component with the role `web`, or is missing although there are two of them. `count` is there only in the second case. |
| `duplicate_name` | A name stands twice in `components`, `env`, `jobs`, `cron`, `smoke`, `checks`, `needs`, `access.roles`, `ai.classes`, `events.emits`, the ids of `desktop.shortcuts`, or a list of an environment or a target. `other` is the place of the first one. A setting that generates a pair of keys also takes its own name with `_PUBLIC` at the end. |
| `env_source_count` | A setting does not have exactly one of `value`, `from`, `template`, `generate` and `prompt`. `found` names those that are there. |
| `literal_secret_value`, `generated_not_secret` | A setting with `secret: true` has a `value`, or one with `generate` says `secret: false`. Version 2 has `secret_in_document` for the first. |
| `literal_secret_in_build_args` | A build argument with a value has a name with `SECRET`, `TOKEN`, `PASSWORD`, `PASSWD`, `PRIVATE`, `CREDENTIAL`, `APIKEY` or `API_KEY`, or the caller says that the value looks like a secret. |
| `prompt_example_secret` | The caller says that the example looks like a secret. |
| `upstream_pr_approval_required` | `upstreamPullRequests.requireApproval` is `false`. |
| `upstream_forbidden_for_link`, `upstream_sync_requires_upstream` | `source.relation` is `link` and there is `source.upstream` or `upstreamSync`. |
| `upstream_prs_require_fork` | `upstreamPullRequests.enabled` is `true` and `source.relation` is not `fork`. |
| `component_ref_unknown` | `component` of a job, a schedule or a smoke test is no component. For a smoke test it must have the role `web`. |
| `http_job_requires_web_component` | A job or a schedule with `http` names a `worker`, or names none and the app has no component with the role `web`. The second case only for an app that runs as containers. |
| `out_of_range` | Processor time below `10m` or above `64`, memory below `64Mi` or above `256Gi`, a volume below `100Mi` or above `500Gi`, memory of a build below `1Gi` or above `64Gi`. |
| `limit_below_request` | `cpuLimit` is below `cpu`, or `memoryLimit` below `memory`. |
| `volume_replicas` | A component has volumes and more than one copy. |
| `image_not_pinned` | `build.strategy` is `image` and the image has no digest. A warning, unless the caller wants an error. |
| `advisory_check` | A check has `required: false`. |
| `reference_syntax` | The text in `from` or a pair of braces in `template` is no reference. |
| `reference_unresolved` | What a reference, `fromEnv` of a build argument or an entry of `domains.publicUrlEnv` names is not there. `expected` says what it needs. |
| `secret_reference_not_secret` | A setting takes a secret and does not say `secret: true`. `fix` says it. |
| `phase_mismatch` | A setting uses another one that is not there in its own `phase`, or a build argument uses a setting with the phase `runtime`. |
| `template_cycle` | Settings use each other in a circle. `entries` has their places in the order in which one uses the next, from the first one in the document. A circle behind another one may be reported only when that one is gone. |
| `template_too_deep` | More than 10 settings use each other one after the other. Only the setting that is number 11 has the issue, not the ones that use it. |
| `generate_validate_conflict` | A generated value has another length than `validate` allows, or one of its samples does not have the pattern. `generated` is its length, if that is always the same. |
| `pattern_unsupported` | `validate.pattern` looks ahead or back, repeats what it found, or the caller cannot read it. |
| `secret_build_arg` | A build argument takes a secret. A warning. |
| `auth_env_not_secret` | `http.authEnv` of a job or a schedule is no setting (`reason` is `unknown_name`) or not a secret (`not_secret`). |
| `cron_invalid` | A schedule is not written as described below. |
| `schedule_too_frequent` | `upstreamSync.schedule` can run more than once in an hour. |
| `reserved_env_name` | The name of a setting starts with `EVER_WORKS_`. Version 2 has `reserved_name` for this. |
| `reserved_name` | A name belongs to something else already, see [names](#names). In version 1 a warning, and the value of the platform wins. |
| `license_declared_mismatch` | `license.class` is `green`, and the caller knows the licence by another class, which is `class`. |
| `keypair_format_unsupported` | `base64url-raw` is used for another type than `ed25519` or `ec-p256`. |
| `keypair_password_invalid` | `reason` is `missing`, `itself`, `unknown_name`, `not_secret`, `not_generated`, or `other_format` for a password beside another format than `pkcs12`. |
| `sourceOfferMissing` | The caller says that the repository is not public, and `license.sourceOfferUrl` is missing. With `source.relation: link` only if `license.spdx` has a licence whose id starts with `AGPL-`, in any letter case, because the linked repository is the original itself. |
| `public_bucket_undeclared` | A bucket in `publicBuckets` is not in `buckets`. |
| `blueprint_repo_outside_org` | The repository of the template belongs to somebody else. |

### Rules of version 2

| Code | Found when |
| --- | --- |
| `exactly_one_of` | Both or none of two fields are there: `command` and `http` of a job or a schedule, `http` and `tcp` of a probe, `value` and `fromEnv` of a build argument. `found` is `both` or `neither`. |
| `form_forbids_field` | The form of the app, which is `form`, cannot use a field. A `worker` has no `volumes` and no `runAsUser` in a component and no `command` in a job or a schedule. Files answer no call, so a static app has no `jobs`, `cron`, `events.listens`, `mail.receives`, `tools.mcp` and `needs[].consumer`, not even an empty list. A form has no block of another form, also in `runtime.alternatives`. |
| `required` | The form `worker` or `static` has no block with its name, or `access.signIn.mode` is `headers` or `oidc` and the block with this name is missing. |
| `public_route_too_wide` | A public route is the whole app, is not in its normal form, or covers a path that only the platform calls: `events.listens[].path`, `mail.receives.path`, `needs[].consumer.path` or `tools.mcp`. `covers` is the place of the first such path. |
| `public_access_proposed` | `access.default` is `public`. A warning, because a person has to agree first. |
| `environment_wider_access` | An environment lets in more people than the document, which says `limit`, or `members` when it says nothing. From the fewest people to everybody: `invited`, `members`, `signed-in`, `public`. |
| `purpose_missing` | An entry of `ai.classes`, `connections` or `needs[].hosts` has no `purpose` or one of blanks only, and the caller has no description for it. A host that is only a text has no place for a purpose, so the path is the one of the host. |
| `secret_in_document` | A setting has a `value` and is a secret, or the caller says that the value looks like one. A setting of an environment is also a secret when the document has one with this name that says `secret: true` or is generated. |
| `environment_shows_secret` | A setting of an environment says `secret: false`, and it is a secret in the document. `fix` puts `true` there. |
| `need_declared_twice` | A need does the same as an entry of `dependencies`, which is `other`: `sql` with the engine `postgres` or `any` and `postgres`, `cache` and `redis`, `files` and `objectStorage`. |
| `override_unknown_name` | A target or an environment changes an entry of `needs`, `components` or `cron` that the document does not have. `what` says what is missing. If the need is there and is no `sql`, its `engines` are an `unknown_field`. |
| `category_unknown` | A category is not in [categories.json](categories.json). A warning. |

[Comparing an app with a target](../app-capability/README.md) has its own codes. They are in the same table, so that a product has one list, but no check of the document alone gives them:

| Code | Meaning |
| --- | --- |
| `target_excluded` | The document says `supported: false` for this kind of target. |
| `form_unavailable` | The target runs no form of the app, or no container beside it. `what` says which of the two. |
| `sql_engine_unavailable` | The target has none of the engines that the app works with. |
| `settled_engine_unavailable` | An installed app has its data in this `engine`. The target does not offer it any more, or the app does not work with it any more. |
| `need_unavailable` | The target does not offer a need of this `type`. `form` is there if it is only missing in this form of the app. |
| `need_option_missing` | The target offers the need, but not this version, extension or option. |
| `sqlite_one_copy` | More than one copy of a component would share one SQLite file. |
| `sign_in_mode_unavailable` | The app trusts headers with the name of a person, and others can reach it without the platform. |
| `limit_above_target` | The app asks for more than the target allows. `wanted` and `offered` are whole numbers. |
| `service_unavailable` | The target does not send mail, or does not receive it. A warning, because the app runs without. |

Two more are for a product that runs a version with fewer [rights](#rights) than it asks for. Both are only information:

| Code | Meaning |
| --- | --- |
| `rights_waiting` | The version asks for more than a person has agreed to, and runs with the old rights. |
| `preview_rights_withheld` | A preview does not have some rights, because nobody vouches for its source. |

A public route has the form that [app-route](../app-route/README.md) describes. The call of a job or a schedule may be below a public route, because it signs in with `authEnv`.

### Places

`targets` and `environments` say what is different at a place. A place is one target, one environment, or both.

1. The changes of the target come first, then those of the environment. So the environment has the last word.
2. A block keeps the fields that a change does not name. This holds for `build`, `build.resources`, `components[].resources` and `access`.
3. `runtime` is replaced as a whole, because a form takes only its own block.
4. In `env`, `build.args` and `build.services` an entry replaces the whole entry with the same name. An entry with a new name comes at the end.
5. An entry of `needs`, `components` or `cron` in a change names an entry of the document, and only its other fields are changed.
6. Every other list is replaced as a whole.
7. An environment can only let in fewer people. A wider value is a mistake and has no effect.
8. If a name stands twice in a list, the first entry counts.
9. A setting of `env` that is a secret in the document stays one, because one forgotten word must not show its value. If the entry of the environment does not say `secret: true`, the field comes from the document. Two entries with one name are a secret if one of them is.
10. A target or an environment that is not in the document changes nothing. Names that start with `x-` are notes. A document of version 1 has no places.

For example, a target and an environment change the same component:

```yaml
components: [{ name: web, role: web, port: 3000, resources: { cpu: 250m, memory: 512Mi } }]
targets:
  node: { components: [{ name: web, replicas: 2, resources: { cpu: 500m, memory: 1Gi } }] }
environments:
  staging: { components: [{ name: web, resources: { cpu: "1" } }] }
```

On `node` in `staging` this is one component:

| Field | Value | Comes from |
| --- | --- | --- |
| `port` | `3000` | `/spec/components/0/port` |
| `replicas` | `2` | `/spec/targets/node/components/0/replicas` |
| `resources.cpu` | `"1"` | `/spec/environments/staging/components/0/resources/cpu` |
| `resources.memory` | `1Gi` | `/spec/targets/node/components/0/resources/memory` |

`origins` has the place here and the place in the document for everything that was changed. What is not below one of its places, comes from the same place of the document. Issues always name places of the document.

A document that is correct as it stands can be wrong at a place, for example when an environment brings in a setting that uses one which is not there. So a product checks it for each place where the app runs. These mistakes of a change are found for every place and without one: wrong fields, names that stand twice, entries that the document does not have, names of the platform, secrets that are written down or shown, and wider access.

### Names

An app reads its settings, the values of the platform and what its needs give from one environment, so each name can be there only once. `reserved_name` is reported for the entry that comes later in this order, and `other` says who has the name:

1. The platform gives `EVER`, `EVER_APP_ID`, `EVER_APP_TOKEN`, `EVER_APP_URL`, `EVER_ENVIRONMENT`, `EVER_GATEWAY_URL`, `EVER_KEYS_URL` and `EVER_SERVICES_URL`. Names that start with `EVER_WORKS_` belong to it too, `other` is `EVER_WORKS_*` then. Every other name may start with `EVER_`.
2. The settings of `env`, then those of the environments. A setting that generates a pair of keys also has its name with `_PUBLIC` at the end.
3. The needs. A name is written in capital letters with `_` for `-`, and each need gives the names below. `ending` is the ending of the one that is taken.

| Type of the need | Names |
| --- | --- |
| `sql`, `keyValue` | the name itself, `_URL` |
| `files` | the name itself, `_ENDPOINT`, `_BUCKET`, `_KEY`, `_SECRET` |
| `vectors` | the name itself, `_URL`, `_KEY` |
| `cache`, `app` | `_URL` |
| `browser`, `images`, `metrics`, `queue`, `state`, `steps` | the name itself |
| `outbound` | none |

A component cannot have a name that is one of the platform's when it is written like this. A role cannot be called `admin` or `user`, because every app has these two.

### References

`from` is one reference. `template` is a text in which every `{{` starts a reference that ends at the next `}}`. Blanks at its beginning and its end do not count. Blanks are those that `trim` removes in JavaScript.

| Reference | Needs | Secret |
| --- | --- | --- |
| `domains.primary.url`, `domains.primary.host` | a component with the role `web` | |
| `build.commitSha` | `dockerfile` or `auto` as `build.strategy` | |
| `components.NAME.internalUrl` | this component with the role `web` | |
| `deps.postgres.` and `url`, `directUrl`, `host`, `port`, `database`, `user`, `password` | `dependencies.postgres`, and `directUrl: true` for `directUrl` | `url`, `directUrl`, `password` |
| `deps.redis.` and `url`, `host`, `port`, `password` | `dependencies.redis` | `url`, `password` |
| `deps.objectStorage.` and `endpoint`, `region`, `accessKeyId`, `secretAccessKey`, `bucket.NAME` | `dependencies.objectStorage`, and this bucket if there is a list | `accessKeyId`, `secretAccessKey` |
| `deps.smtp.` and `host`, `port`, `user`, `password`, `from`, `secure`, also as `platform.smtp.` | `dependencies.smtp` | `password` |
| `env.NAME`, only in `template` | this setting | if the setting is one |
| `${app.url}`, from version 2 | a component with the role `web` | |
| `${needs.NAME.url}`, from version 2 | this need with the type `app` or `cache`, for containers also `sql` or `keyValue` | unless the type is `app` |

An app that runs as a worker or as static files needs no component for its address and no `build.strategy` for its commit.

1. The references of version 2 are written exactly as here, without blanks inside. In `template` only a `${` with `app.` or `needs.` behind it starts one. Blanks may stand between them, so `${ app.url }` is a mistake and not plain text. Every other `$` is plain text, because other programs use it too, and so is a `}}` without a beginning. A text that needs `${app.url}` word by word goes into `value`.
2. If a template has more than one reference, `number` says which one is meant.
3. A name is not reported while an entry of the same list has a wrong name or none, because that entry may be the one that is meant.
4. A setting that uses a secret is a secret too, through any number of templates.
5. Without `phase` a setting has the phase `runtime`. A setting may use one with the same phase or with the phase `both`.

### Generated values

| `generate.kind` | Number of characters |
| --- | --- |
| `base64` | 4 for every 3 of `bytes`, the last group filled up with `=` |
| `hex` | 2 for each of `bytes` |
| `chars` | `length` |
| `uuid` | 36 |
| `keypair` | 43 as `base64url-raw`, otherwise not fixed |

`bytes` and `length` are 32 if they are missing. `validate.pattern` is searched in the value, so it needs `^` and `$` for the whole value. It is tested with three samples, unless the number of characters is not fixed. A sample takes every fifth character of its alphabet and starts again at its end. The samples begin at the characters 0, 26 and 52, for an alphabet with 16 characters at 0, 10 and 5. Alphabets begin with the capital letters, then have the small letters, the digits, and at the end their signs in the order `!#%+,-.:=?@^_~`, `+/` or `-_`. The alphabet with 16 characters has the digits first. In a UUID the hyphens, the `4` of its version and the sign of its variant (`8`, `a` and `9` in the three samples) then replace the characters at their places. In `base64` and in a pair of keys the bits of the last character that are not used are zero. A pair of keys has the alphabet that ends with `-_`. The [examples](vectors/documents.json) have the samples of every kind.

### Schedules

A schedule has five fields with blanks between them: minute (0 to 59), hour (0 to 23), day (1 to 31), month (1 to 12) and weekday (0 to 7, where 0 and 7 are Sunday). A field is a list with commas. An entry is `*`, a number, or a range such as `1-5`, and may have a step such as `*/10`. A number with a step, such as `5/10`, starts a range to the end. A number has only the digits `0` to `9`. Months and weekdays may have their first three English letters instead, in any letter case. An empty entry of a list is ignored when there is another one.

A schedule can run more than once in an hour when it names two or more minutes and one of its days exists: `0,30 3 31 2 *` never runs, but 29 February counts. A weekday other than `*` always exists.

### Secrets

A setting of `env` is a secret when it has `generate`, or when it has `secret` with anything but `false`. A reader must not look at `secret` alone, because a generated value is a secret without saying so. Every other setting that takes a secret has to say so itself, see `secret_reference_not_secret`. The [examples](vectors/documents.json) under `settings` show this.

### Rights

A right is something that the app asks for and a person gives. It has a `kind`, and where the table says so a `name` and `values`. `purposes` has what the author says about it, without texts of blanks only. [rights.json](rights.json) has the kinds in their order with an English sentence for each, and the [examples](vectors/rights.json) have a row for every rule.

| Kind | The document says | `name` | `values` |
| --- | --- | --- | --- |
| `access` | `access.default`, or `members` without it | the level | |
| `admins_may_open` | `access.adminsMayOpen` is not `false` | | |
| `sign_in` | `access.signIn.mode` is not `identity` | the mode | |
| `public_route`, `token_route` | An entry of `access.publicRoutes`. `token_route` is one with `tokenOnly` | the path | its methods, `GET` without a list. `GET` brings `HEAD` |
| `public_files` | A need of the type `files` with `public: true`, or an entry of `dependencies.objectStorage.publicBuckets` | the need or the bucket | |
| `foreign_origin`, `frame_origin` | An entry of `access.foreignOrigins` or `access.frameable` | the origin | |
| `cross_origin` | `access.resourcePolicy` is `cross-origin` | | |
| `app_cors` | `access.cors` is `app` | | |
| `model` | An entry of `ai.classes` | the class | |
| `connection`, `app_connection` | An entry of `connections`. `app_connection` is one with `as: app` | the other service | its scopes. An empty list is only the account |
| `ability` | An entry of `desktop.abilities` | the ability | |
| `host` | An entry of `needs[].hosts`. Without a purpose of its own it has the one of the need | the host | |
| `browser` | A need of the type `browser`. It can open every page, so the list of hosts does not limit it | | |
| `event` | An entry of `events.listens` | the event | |
| `sends_mail` | `mail.sends` is `true`, or `dependencies.smtp` is there | | |
| `receives_mail` | `mail.receives` is there | | |
| `tools` | `tools.openapi` is there, and `include` is no empty list | | `include`. Without it there is no list, and that is every tool |
| `tool_server` | `tools.mcp` is there | | |

1. The rights of a document are those of one place, with the changes of its target and environment. A document of version 1 has `access` with `members` and `admins_may_open` like an empty one, and what its `dependencies` ask for. So a step to version 2 asks for nothing new by itself.
2. Two entries with the same kind and name are one right with the values of both. The list is sorted by kind, then by name, and the values by their characters. A route that matches nothing or has no method is left out, and so is everything that is wrong in the document.

[right-fields.json](right-fields.json) says for each field of the schema which right it asks for, or why it asks for none. A test compares it with the schema and with the code, so a new field needs a decision: does it let somebody in, or something out?

**Comparing.** The rights that were given are compared with those that a document asks for. If they have no `access`, nobody has decided who may open the app, and it counts as `members`. A new app, for which nothing was given at all, also has `admins_may_open`. Each right that the document asks for gives one line, with one of these changes:

| `change` | Meaning |
| --- | --- |
| `same` | It was given with the same values. Other purposes make no difference. |
| `narrower` | All that it gives was given already, but in another right or with more. |
| `wider` | Something of it was given, and something is new. |
| `added` | Nothing of it was given. |
| `removed` | A right that was given and that the document does not ask for any more. |

3. Only `added` and `wider` need a person. `before` has the rights that were given and have something in common with a `narrower` or `wider` one.
4. A level has something in common with every other level, and the one for more people has more. A route with `/*` at its end covers every path that starts with the rest, for routes of the same kind. Every other right has something in common only with the one of the same kind and name.
5. A right without any value is nothing, except a connection. A right without a list of values has all of them.
6. A route or another right that was given is not `removed` if what the document asks for still covers it.

**What counts.** Without an answer of a person the app has what the old and the new rights both give, so what is `removed` or `narrower` counts at once. A yes counts for a right with exactly the same kind, name, values and purposes. `access` is different: it stays as it was decided, also if the document asks for fewer people, until somebody says yes to its line. If nobody has decided, the level with fewer people counts, `members` or the one of the document. The purposes are always the new ones. The same answer again changes nothing. A right that is not there has the value of an empty document: without `sign_in` the app has the mode `identity`, also while another mode waits. So a product keeps the running version until somebody answers a line of the kind `sign_in`.

**A preview** from a source that nobody vouches for has no `connection`, no `app_connection` and no `sends_mail`. They are marked with `withheld` in the table. Whether it gets data of production is no right. It must not.

**The hash** binds an answer to what a person saw, with the purposes. To remember what somebody refused, take the purposes out first: other words are no reason to ask again. It is `sha256:` with 64 hexadecimal digits over this JSON text in UTF-8, without blanks: a list in the order of rule 2, with the list `[kind, name, values, purposes]` for each right. What is not there is `null`, and `purposes` is then an empty list.

## Writing back

A program that changes one value of a document changes only the text of that value. Everything else stays byte for byte: comments, the order of keys, keys that start with `x-`, quotes, indentation, line ends and a byte order mark. The [writing examples](vectors/patch.json) have `documents`, one text with comments of every kind in five forms (plain, CRLF, four spaces, byte order mark, `---` and `...`), and `rows`. A row names a document, a `path` of keys and the new `value`, and has the text that must be `written`, exactly.

1. A text keeps the quotes of its place. Without quotes it stays without them while it reads as the same text. Otherwise it gets double quotes, or single quotes when it holds a double quote. A number or `true` is written without quotes.
2. A new key comes after the last key of its block with the same indentation, or at the end of a flow mapping. A new block is written as a block.
3. A value under an anchor is changed there. Every alias of it then gives the new value; rows with that note show it.
4. A row with `refused` changes nothing and gives that code: `aliased_value` for a value that the document reaches through an alias, because the change would reach other places.
5. A change that a program cannot make this way is refused; the document is never written anew.
