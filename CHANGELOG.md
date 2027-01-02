## [Unreleased]

### Added

- **GitHub project** in the New coordinator form: name it like `owner/repository` or paste its address, and it is cloned
  for the threads to work on.
- Each thread the coordinator starts in a git repository works on a branch and in a folder of its own. An Editor sets
  the branch they begin at, what their names begin with and a set-up command. The folders of finished threads are
  removed, but never one with work that is nowhere else.
- Work beyond the limit waits in a queue the server keeps, shown in the list, and starts by itself once there is room.
  Before, it was refused and left to the coordinator to remember.
- Threads open pull requests for their work, and the list shows how each stands: its checks, its review, whether it
  merges by itself. New groups **Ready for review** and **Landing**. A merged pull request resolves its thread and
  removes its folder. It needs GitHub's command `gh`, signed in on the computer threads work on.
- A thread sees to its own pull request: it hears of failed checks with their logs, of conflicts, and of comments by
  people who may change the repository. After three tries in a row it waits for you.
- A thread may say that its report needs nothing of the coordinator: it stands in the chat, and the coordinator
  reads it with what comes next instead of taking a turn for it alone.
- **Notes** the coordinator and the threads keep for each other, in the Coordinator's settings: every thread gets their
  list and reads one when it needs it. The place's **Instructions** can be written there, too.
- **Pause all** stops the threads at work and holds the queue until **Resume**, which has them go on.
- **The coordinator's model** and **New threads' model** in the settings.
- **Model** in the New coordinator form, chosen before anything is made: the coordinator and its threads begin with it.
  Before, one made in a Pi with no model set for new sessions couldn't answer until someone chose one under its chat.
- **Suggested** threads: asked to propose first, the coordinator lists what it would start, and you start one, start all
  or dismiss them.
- Threads that only read: those that look something up, check or plan can't change files, until you let them.
- **Schedules**: threads that start by themselves on days of the week, once a month, every few hours or once. Ask the
  coordinator for one or add it in the settings.
- **Alerts** when a thread asks something, can't go on, has a pull request ready for review or is done: in your browser,
  and sent to a phone or a chat through ntfy, Slack or any address that takes JSON.
- **Several repositories**: list more than the place's own in the settings, and a thread that needs several gets a folder,
  a branch and a pull request in each.
- **Files** in Context: files and folders you name to all threads, picked on the computer or uploaded from yours.
- **Suggest a setup**: a thread reads a new project first and suggests a set-up command, instructions, schedules and
  first tasks, which you accept one by one.
- **Messages to other projects**: the coordinator can write to another project's, once you have read the message and allow
  it: once, always, or not at all. Roam's own messages between agents no longer go from one project to another.
- **Usage** in Context: what each thread spent, in tokens and money, and all of them together. Ask the coordinator, too.
- A thread that reaches its model's **usage limit** goes on by itself once that resets, and so does the coordinator.
- **Threads**, with an arrow, above an open thread goes back to the list, on a phone too. The ✕ at its end still does.
- A **session you already have** can be moved in: the coordinator hears in short what was done in it before.

### Fixed

- In a workspace without a folder each thread worked in an empty one of its own, so its Files didn't show what it made
  for the others. Those the coordinator starts now share its own, each told to keep its files in a subfolder there.
- A thread failed at once where its workspace has no model set for new sessions. It now starts on the coordinator's own, and one
  that began without gets it with the coordinator's next message.
- A thread waiting for a person's answer was at times reported as done, when Pi recorded its question a moment late.
- The end of a thread's run was at times missed while the coordinator's session was starting, so the thread counted as
  working for minutes.

### Changed

- The coordinator hands work on more surely, also on a small model: it is offered the tools that start and tell threads
  as directly as those that read files, and may not run commands or change files itself.
- A fork of [badlogic's Coordinator](https://github.com/badlogic/pi-roam-coordinator) 0.2.0 under its own name,
  `radumarias.coordinator`, shown as **Project coordinator**, so both can be installed in one Pi. Its
  coordinators are its own: it doesn't take over those of the other plugin, and the agents' tools begin with
  `radumarias__coordinator__`.

## [0.2.0]

### Added

- The coordinator is told when there is room again for work it was refused.
- **Coordinator tools** in a place's settings: whether agents there may make coordinators.
- The coordinator can read what was said in a thread, and a long message whole.

### Changed

- A report is kept until the coordinator has it: once per run, never sent to another place, and not lost when someone
  stops the coordinator.
- When something happened in a thread unseen (the plugin was off, the thread was elsewhere), the coordinator is told in
  one line when, and reads the thread before it acts.
- The coordinator starts every piece of work at once instead of holding some back by itself.
- A report names the question a person answered, whole, with its choices.
- A thread the coordinator started counts for the limit while Private, and so does one with only a subagent at work.

### Fixed

- A coordinator inside another one shows its own chat.
- A guest of one thread can no longer read the place's goal and limit.
- A coordinator's session deleted while the plugin was off is made anew.
- An answered thread at work again no longer says that it waits, and an opened report no longer repeats its start.

## [0.1.0]

### Added

- Coordinators: a place with one conversation that starts threads, each a session of its own, and a list of what every
  thread needs from you, with its questions answered in place.
- The app on Home: every coordinator you can open, what waits for you first, and New.
- Reports that carry what people wrote and answered in a thread, and links to what it made.
- A limit on how many threads work at once, kept by the server.
- An agent tool that makes a coordinator.
