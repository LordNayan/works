# S5. Desktop bridge and native helper

What a web app may do when it runs inside a product's desktop shell: Ever Works Desktop (Electron), or the desktop shell of the other product that implements
these contracts. The same app code works in both and in a plain browser, where it finds out that the bridge is missing.

## 1. In the page

<!-- prettier-ignore -->
```ts
window.ever?.desktop            // undefined in a browser
  .version                      // "1"
  .abilities()                  // Promise<{ name, state: "granted" | "ask" | "denied" | "unsupported" }[]>
  .request(name)                // asks the person; resolves to the new state
  .call(method, params)         // Promise<result>, rejects with { code, message }
  .on(event, handler)           // returns a function that stops listening
```

Only this object exists. No Node, no native command of the shell's framework, no file paths, no shell.

## 2. Abilities, version 1

| Ability                                    | Methods                                                          | Events                           | Notes                                                                                                                                                                                                                                                                                                 |
| ------------------------------------------ | ---------------------------------------------------------------- | -------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `notifications`                            | `notify.show`, `notify.badge`                                    | `notify.clicked`                 | app name and icon always shown. `notify.show` may name up to two `actions: [{ id, label }]`; the event says which one; where the system has no buttons, a click opens the app                                                                                                                         |
| `files.open`                               | `files.open { types, multiple }`                                 |                                  | system dialog; returns content handles, not paths                                                                                                                                                                                                                                                     |
| `files.save`                               | `files.save { name, data }`                                      |                                  | system dialog each time                                                                                                                                                                                                                                                                               |
| `clipboard.write`                          | `clipboard.write { text \| image }`                              |                                  | needs the window in front                                                                                                                                                                                                                                                                             |
| `shortcut`                                 | `shortcut.set { id, keys }`, `shortcut.clear`                    | `shortcut.down`, `shortcut.up`   | press and release events, so push-to-talk works with a combination; the person confirms and may change it; clashes are reported; combinations of the system cannot be taken. Without the helper only `shortcut.down` exists; `abilities()` then says `shortcut: pressOnly`                            |
| `autostart`                                | `autostart.set { on }`                                           |                                  |                                                                                                                                                                                                                                                                                                       |
| `microphone.transcribe`                    | `speech.start { source: "microphone", language }`, `speech.stop` | `speech.partial`, `speech.final` | text only                                                                                                                                                                                                                                                                                             |
| `system-audio.transcribe`                  | `speech.start { source: "system" }`                              | same                             | text only; meeting indicator on                                                                                                                                                                                                                                                                       |
| `microphone.record`, `system-audio.record` | `record.start`, `record.stop`                                    | `record.level`, `record.done`    | audio file; asked separately from text                                                                                                                                                                                                                                                                |
| `insert-text`                              | `insert.text { text }`                                           | `insert.result`                  | at the cursor of the program in front, result may be `copied`. Only within 10 seconds after the person's own action; plain text; line breaks and control characters removed unless a separate grant allows several lines; length limit; never into the shell's own windows; the clipboard is put back |
| `window`                                   | `window.setTitle`, `window.compact`, `window.panel`              | `window.focus`, `window.blur`    | own window only. `panel` floats and does not take the focus; a strip drawn by the shell names the app                                                                                                                                                                                                 |
| `open-link`                                | `link.open { url }`                                              |                                  | `https`, `mailto`; asks for unknown hosts                                                                                                                                                                                                                                                             |

Never, in any version: run a program, read the file system freely, read the clipboard in the background, read the screen without
the system's picker, deliver raw key strokes, talk to another app's window.

Reserved names for version 2: `call.detect`, `screen.capture`, `share.target`, a shortcut of one modifier key alone. `abilities()` tells
per operating system what exists.

`files.open` handles die with the page. `speech.*` gives the app text; the audio stays with the shell unless `*.record` is granted.

## 3. Who may call

1. The bridge exists only for the top-level document of a view, and only while that document's origin, **as the engine reports it at
   the time of the call**, is the app's registered origin. Every check is made on the native side at each call; nothing in the script
   that the shell puts into the page is trusted. Frames never get the bridge. Where the engine names the calling frame, a call from a
   frame is refused. Where it does not, the shell gives a random key to the top-level document alone at its start, keeps it out of
   reach of other scripts' globals and asks for it on every call; and it blocks frames from other origins in that view unless the App
   spec allows them. A script that an app loads from somewhere else has the app's abilities.
2. Grant = app + origin + ability + this computer, given at first use after a click in the app, and taken back in one place with
   effect at once, also for a running recording. The dialog is a window of the shell, outside the app's view, and names the app by its
   installed name and origin, not by a text from the page. Where the engine does not report clicks, the rule "only after a click" is
   replaced by: one dialog per ability and app, and none again in this session after a refusal.
3. The operating system gives its consent to our program, so our own grant is the only thing between two apps. Both are needed.
4. Microphone and system audio show the shell's own indicator with the app's name the whole time, and a stop button.
5. Each grant, refusal and use of a recording ability is written to a local list the person can read.
6. Arguments are checked against the schema before anything happens. At most 50 calls a second per app; at most 8 waiting.
7. The console of the product is also a page: it gets product functions only on its own origin, with the same check.
8. The engine's own permission requests from an app's view (microphone, camera, screen, place, notices, reading the clipboard,
   devices) are refused, so the bridge with its indicator is the only way. Taking a grant back also resets what the engine remembered.
9. When a view leaves the app's origin (navigation or redirect), every handle, stream and recording of that view ends at once.

Error codes: `unsupported`, `not_granted`, `denied_by_system`, `needs_click`, `bad_params`, `busy`, `gone`, `failed`.

**Which answer a page gets**, the same in both shells:

| What stops the call                                          | A call answers                                                                         | `abilities()` says              |
| ------------------------------------------------------------ | -------------------------------------------------------------------------------------- | ------------------------------- |
| 1 to 3: wrong window, origin or document                     | `not_granted`, with no other word                                                      | `unsupported` for every ability |
| 4: unknown method, reserved name                             | `unsupported`                                                                          | `unsupported`                   |
| 4: `params` or size                                          | `bad_params`                                                                           | –                               |
| 5: limits                                                    | `busy`                                                                                 | –                               |
| 6: not declared · 7: forbidden by the workspace · 8: "Never" | `not_granted`                                                                          | `denied`                        |
| 8: `ask`, and the click rule does not allow a dialog         | `needs_click`                                                                          | `ask`                           |
| 8: "Not now"                                                 | `not_granted`                                                                          | `ask`                           |
| 9: the system's consent is missing                           | `denied_by_system`                                                                     | `denied`                        |
| 10: a rule of the ability, a helper that ended for good      | `failed`; a handle or stream that ended: `gone`; a second stream of one source: `busy` | –                               |

## 4. Isolation between apps

Own storage profile and cookies per app and account; new windows denied unless they are the app's own origin; downloads through
the shell's dialog; addresses of this computer and the local network are blocked where the engine lets the shell filter requests,
unless the App spec names them and the person agrees; where it does not (the list comes from spike 3), apps that are not reviewed are
opened in the system's browser instead of the shell; sign-in with outside providers in the system's browser, back by a link that only carries a one-time code.

## 5. Native helper

One Rust program per operating system, started by the shell, for what neither web engine does well: key-up of a global
shortcut, audio capture, speech to text, insertion.

- The shell starts it as a child, with a random key on its standard input. It listens on no port. It ends when the shell ends.
  Where programs on this computer are offered a local speech address, the **shell's local gateway** answers it, with its own key, and
  passes the audio to the helper by pipe.
- One JSON object per line: `{ "id", "method", "params" }`, `{ "id", "result" }` or `{ "id", "error" }`, `{ "event", "params" }`. The first
  exchange is `hello` with protocol version and a list of what this system can do. A different major version is refused.
- Audio goes over a second pipe in frames: length, stream id, time, 16 kHz mono 16-bit samples.
- The helper knows no apps and no grants: those stay in the shell. It never opens a network connection; models are downloaded by
  the shell, checked by hash.
- Its source is one shared crate. Each product pins a version, builds it and signs its own copy; on macOS
  it sits inside the app bundle, so the system counts its permissions to the app. The fixtures test that it opens no connection.
- A crash is reported as `failed` and it is started again, at most three times a minute.

## 6. Running an app on this computer

The shell shows three kinds in one list: apps at a gateway, apps in a connected cloud, apps on this computer. A local app uses the
gateway protocol with the local profile of S2 §8. The local console and local apps are remote pages for the shell: they are never the
shell's bundled page and get no native command except this bridge. Apps that were neither built by the person nor reviewed run only
inside a virtual machine or container engine; the shell says what is missing and offers the cloud. An app built by an agent from a
prompt counts as built by the person only after the person saw its list of rights. The worker runtime's child process has no way to
local addresses unless the App spec names them.

## 7. Proof

Fixtures in `fixtures/S5/` with a fake helper that plays a file as a microphone, used by both shells: each method, each refusal, a
page from another origin, a frame, a redirect to another origin while a recording runs, taking back a grant, argument checks, the
helper crashing, a wrong version, two apps wanting one shortcut. One small sample app, _Voice notes_, written by us, uses every
ability and is the acceptance test on Windows, macOS and Linux.
