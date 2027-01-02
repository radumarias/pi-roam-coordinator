# Project coordinator

One conversation that never ends, with a coordinator: you write everything there. It answers quick things itself and
starts a thread for each piece of work, several at once. Beside the chat you see which threads work, which are done and
which wait for you, and you answer a thread's question right there. Experimental: it changes as we use it.

A fork of [badlogic's Coordinator](https://github.com/badlogic/pi-roam-coordinator) by Mario Zechner, under a name of its
own (`radumarias.coordinator`): both can be installed in one Pi, and neither reads what the other keeps.

<picture>
  <source media="(prefers-reduced-motion: reduce)" srcset="docs/coordinator-still.png">
  <img src="docs/coordinator.webp" alt="One message asks for two tea notes and a price comparison. Three threads start beside the chat, one asks how strong black tea should be and is answered in the list, their reports come into the chat, and the finished price table is opened.">
</picture>

*The app is real, its model's answers are scripted.*

## Install

Into a running Pi (Pi Roam 1.12 or newer): **Add plugin** on the Plugins page with this repository's address, or from a
terminal on the Pi's machine:

```sh
pi-roam plugin install https://github.com/radumarias/pi-roam-coordinator
```

It makes no coordinator by itself, only the **Project coordinator tools** in the Global settings: the switch for the
tool with which agents make one. Press its tile on Home, then **New coordinator**; or **+ New** in any place, then
Project coordinator. An agent makes one when asked to, where it may make places.

### With a project from GitHub

1. **New coordinator**, and under **GitHub project** write `owner/repository` or paste its address.
2. **Clone into** is `~/dev` on this device unless you choose another folder or computer. The project gets a folder of
   its own in there.
3. **Make** clones it: leave the page open meanwhile, a large one takes minutes. Then write what you want done.

It is cloned with `gh`, so for a private project be signed in on that computer (`gh auth login`), or with git alone,
also through ssh where you paste such an address. Where you are signed in to `gh`, git signs in as it does in the clone,
so threads can push. A clone that is there already is used as it is, and nothing is made over a folder with something
else in it. For a project that isn't on GitHub, clone it yourself and choose its folder under **Threads work in**.

What happens then is under [Threads that change code](#threads-that-change-code) and [Pull requests](#pull-requests).
For a coordinator you already have, set the folder in the place's Settings under Session defaults: it counts for new
threads.

## How it works

- **A coordinator** is a place. It holds the coordinator's own session, the chat, and its threads: ordinary sessions
  right beside it. So a thread can be opened, written to (also while it works), stopped, given another model or machine,
  renamed, moved, shared and archived as any session. You can start one yourself; the coordinator knows of it.
  The coordinator itself answers questions and reads files; it can't run commands or change files, which
  are a thread's. A subagent of its may run commands to look something up.
- **Threads** is the list, by what each needs from you: ready for review (its pull request is open), waiting for you (it
  asks you something, or it failed), working, landing (its pull request merges by itself), new for you, idle, and
  resolved (marked so by you or the coordinator, its pull request merged, or quiet for a week). A row says in a sentence
  where the thread stands.
- **Context** lists the documents, widgets and boards made here and in the threads, and above them your **Files**.
- **Files** are files and folders you name to every session here, such as a specification or a folder of examples. An
  Editor adds them in Context: picked on a computer threads work on, or uploaded from the device the page is open on.
  Each opens beside the chat, and a line may say what it is for. The coordinator and every thread, a Private one too, are
  told where they are and read what bears on their task. Nothing is copied but what you upload: a file taken off the
  list stays where it is. Whoever may read the workspace sees the names and paths, but opens a file only where Roam lets
  them. There are at most 50; add the folder instead of all that is in it.
  Uploads are kept with the coordinator's own session: were that deleted for good, those who may not use the computer
  could no longer open them.
- **Reports:** when a thread's run ends, the coordinator reads its answer and checks it against what was asked. The chat
  shows a line with links to the thread and to what it made. A thread that only answered you in itself reports nothing,
  but the next report says what people wrote and answered there.
  A thread may say that its report needs nothing (all is done as asked, nothing is open). The chat shows it, marked
  **Needs nothing**, and the coordinator reads it with whatever it does next instead of answering it alone: that would
  cost a turn of its model. Such a report leaves no unread mark on the chat, only on its
  thread. A failure, or what people said in the thread, always wakes the coordinator.
  A report comes once per run and waits while it can't be told: the coordinator's session is archived or elsewhere, or
  the thread is Private.
- **The limit:** how many threads work at once (4 at first) is kept by the server. Every working thread counts, one with
  a busy subagent too, but only what the coordinator starts or wakes is held back; what people start or write to always
  runs. The line under the name opens the limit and the goal, which every thread reads.
- **The queue:** work there is no room for waits on the server, listed under **Queued** in the order it goes, and starts
  by itself when a thread is done, also after a restart. Who may resolve threads may put work first or take it out, and
  so may the coordinator. What waits for a thread is given once that is done with what it does, also for a person, and
  goes with it when it is stopped by the coordinator or marked resolved. What can't start though there is room stays in
  the list with why, holds up nothing behind it and is tried again, less often each time; the coordinator is told once.
- **Suggested:** ask the coordinator to propose first, or tell it a big goal, and it lists the threads it would start
  above the others instead of starting them. Who may resolve threads starts one or all, or dismisses them there, or says
  so in the chat. What was started goes through the queue. At most 20 wait at once.
- **Threads that only read:** one the coordinator starts to look something up, check or plan is marked **Only reads**: the tools that
  change files are refused there, also to its subagents, and it gets no branch. **Let it change files** above the
  thread ends that; it goes on without a branch, so for changes to code have the coordinator start another. It may still run commands, and those can change files: this prevents mistakes, it is no wall.
- **Instructions** are what every session here is told, such as how you want code written and checked. They are Roam's own
  Instructions at this place; the Coordinator's settings show them, so you needn't look for them. Those of the places
  above count as well.
- **Notes** are what the coordinator and the threads remember for each other: a name, a line saying what it tells, and
  a text. Every session but a Private one gets the list of names and lines and opens a note when it needs it. The coordinator and the
  threads add, correct and drop notes by themselves; an Editor does under the settings, where everyone here can read
  them. There are at most 50, so the list stays short. They are no place for secrets: all sessions here read them.
- **Pause all**, above the threads, stops those at work with their subagents and holds all that is to begin: what the
  coordinator starts or tells and news of pull requests wait in the queue. The app sees to it, not the model. The
  stopped threads wait there first, to go on at **Resume**, as many at once as may work; take one out and it stays
  stopped. You can still write to the coordinator, and to a thread yourself, which answers. What people had written to a
  thread at work that it didn't read yet goes back to their composer, as with any Stop. A Private session is left alone.
- **Two models:** the settings have the coordinator's model, the one under its chat, and the one new threads begin with.
  A strong one to plan and a smaller one for the work saves credit. A task may still name another when you ask for one.
  Both begin with the **Model** chosen in the form that made the coordinator. Until you choose, it shows the one set for
  new sessions in that place. Where none is set it shows the first one offered: the coordinator begins with that, and
  threads use whichever the coordinator has.
- **A branch and folder per thread:** where the place's folder is in a git repository, each thread the coordinator starts
  works on a branch of its own, in a folder of its own. See [Threads that change code](#threads-that-change-code).
- **Set up** opens the place's Settings: models, machines, instructions and the rest are Roam's own. With a plugin
  installed that draws places and their settings, it may open there instead.

## Threads that change code

Threads at work at once don't get into each other's changes, and none touches your own copy of the code. This needs a
place whose folder is kept in a git repository, and git 2.31 or newer on that computer. Where the place has no folder
set, the one the coordinator itself works in counts. In any other place threads share that folder. For
an empty one each, choose Scratch folder for a new coordinator where it asks what threads work in: left as it is, though
it says the same, those the coordinator starts share its own.

- A thread's folder is a git worktree in `~/.pi-coordinator/<repository>/`, on a new branch (`thread/<title>-<id>`).
  It begins at the remote's newest default branch; without a remote, at what your copy has checked out. The list shows
  the branch, and "Getting its folder ready" until it is there. The thread's work waits for it.
- Under the limit and the goal an Editor sets the branch threads begin at, what their branches' names begin with, and
  a **set-up command** that runs in each new folder, such as `npm ci`. It is any command, run as the person Pi runs
  as, so only people may set it, never an agent. It finds your own copy's path in `PI_MAIN_FOLDER`, to copy a `.env`
  from, say. When it fails, or takes over 30 minutes, the thread starts all the same and is told.
- When a thread is resolved and has been quiet for an hour, or was archived or deleted, its folder is removed. One
  with changes not committed, or with commits that are on no branch, is kept and listed under **Kept folders** with
  why, or, when its thread was Private, not listed. The branch stays, unless all of it is in the branch it began at.
- A thread moved to a place without a coordinator keeps its folder, also when it is archived there: nothing would make
  it again.
- **Files git ignores go with the folder**, such as a `.env` or build output: nothing counts them as changes.
- A thread told something after its folder was removed gets it back, on its branch. While someone has that checked out,
  it goes on from it on a new one.
- Threads you start yourself, and those the coordinator says need no code, work in the place's own folder. Where it has
  none, those you start yourself get an empty one, as Roam gives every session.

## Several repositories

One change may need more than one repository, such as an app and its server. An Editor lists the others under
**Repositories** in the Coordinator's settings: a folder on a computer your threads work on, or a project from GitHub,
which is cloned into `~/dev` there. The place's own needs no entry; the coordinator calls it `own`.

- The coordinator names the ones a thread needs. The thread gets a folder in each, all on a branch of the same name, and
  works in the first. It is told where the others are.
- Each may have its own branch to begin at and its own set-up command. Those of the place count for its own alone; what
  branches' names begin with counts for all.
- The thread begins once all its folders are ready. What went wrong in one of them is told with its name.
- Each repository has a pull request of its own, shown and followed by itself. The thread is resolved once all of them are
  merged, and not while it has commits in another repository without one.
- Each folder is removed or kept by itself: one with something left in it keeps no other.
- A thread works on one computer, so repositories on different ones can't go together.
- Who adds one or changes how threads work in it must be allowed to use its computer, as its command runs there.
  Taking one off the list touches neither the repository nor the threads at work in it.
- Everybody who reads the project sees the names and paths, and so do the coordinator and its threads.

## Pull requests

Where the repository is at GitHub, a thread that changes code ends its work with a pull request, unless its task says
otherwise. The coordinator reads GitHub's side of it through `gh`, GitHub's command, on the computer threads work on.

- **It needs `gh` installed and signed in there**: get it at [cli.github.com](https://cli.github.com), then run
  `gh auth login`. Without it threads work as before, and the Coordinator's settings say what is missing. Threads and
  the list act on GitHub as whoever is signed in there.
- The list shows the pull request under its thread, with a link and one state: draft, checks running or failed, has
  conflicts, changes requested, approved, merges by itself, merged or closed.
- An open one puts its thread in **Ready for review**, once that rests; one that merges by itself (it is in the merge
  queue, or set to merge once its checks pass) in **Landing**. A draft stays where its thread would be without one.
- It is asked for when a thread's run ends and every minute while checks run or the thread was just at work; the longer
  nothing happened there, the less often, but at least every half hour.
- Once it is merged, its thread is resolved and its folder removed, unless something in it isn't committed, the thread
  has commits beyond it, more work waits for the thread, or that waits for an answer of yours. Nobody but you, or a
  thread you told to, merges anything.
- The pull request is the one of the thread's own branch, or of one it went on to, never someone else's that it only
  looks at, nor one opened before the thread began.
- Only pull requests from the repository a branch was pushed to count, not one from a stranger's copy. A server of your
  own counts as GitHub when its name begins with `github.` or ends in `.ghe.com`, and is asked only where `gh` is
  signed in to it: with the token in `GH_ENTERPRISE_TOKEN` alone, name the server in `GH_HOST`, too.
- An Editor can have them opened as drafts, in the settings.
- **A thread sees to its own pull request.** When checks failed it hears which, with the end of their logs, once all have
  ended; when there are conflicts, to merge the branch it goes to; and what people wrote there. That waits in the queue
  like other work, and not while the thread works, asks you something, was stopped or is resolved. While it waits it is
  kept up to date, and dropped once there is nothing left to mend. An Editor can switch it off; on again, threads hear
  only what is written from then on.
- After three tries in a row that didn't have its checks pass or its conflicts gone, the thread is left alone and stands
  under **Waiting for you**. It goes on once its checks pass, or you write a comment there.
- **Only comments by who may push to the repository are passed on**, and by whoever `gh` is signed in as. Anyone can
  comment on a public repository, and a thread does as it is told. GitHub is asked what each may do; where it doesn't
  tell, as of a project that isn't yours, they don't count. Nor do programs' comments, which may quote anyone. The list
  says how many others there are.

## A suggested setup

For a new coordinator with a GitHub project, a thread reads the project first and suggests how to set the workspace up: the
command that makes a new folder ready to work in, instructions for every session, schedules and first tasks. Switch
**Suggest a setup** off in the form if you don't want it, or on for a folder of your own. In the Coordinator's
settings you can ask for it at any time.

- That thread can read files and propose, and nothing else: it runs no commands, starts nothing and keeps no notes. The
  coordinator hears only that it looked and can't read what it says: that is for you, in the thread. Don't move the thread
  to where there is no coordinator: there it is a session like any other. Like all others it waits for room, and uses the model new threads begin with; it waits where none is
  chosen yet.
- **Nothing counts before an Editor accepts it**, one by one, in the list. You see each whole first: what is in a repository
  may have been written by anyone, and a set-up command runs on your computer.
- Accepted instructions go under those that are there. A command takes the place of the one set before.
- An accepted task starts a thread as soon as there is room.
- Asked again, it replaces what nobody decided on.

## Schedules

"Every weekday at 9, check the dependencies": ask the coordinator for it, or add it in the Coordinator's settings. At
each time a new thread starts with that task, and its report comes to the coordinator like any other.

- A schedule runs on days of the week, on a day of every month (the last one where a month is shorter), every so many
  hours, or once. Its times are by the clocks of its own time zone: your browser's when you add it, the one of the
  computer Pi runs on when the coordinator does, unless you name another.
- **Pi has to run then.** What a schedule missed while Pi was off happens once, at its next start, however many times that was.
- A run waits in the queue like other work: for room, and while all work is paused.
- Runs don't pile up: while the last one still waits, works, asks you something or couldn't begin its
  work, the next is left out.
- A run of a schedule that **Only reads** is resolved by itself where it says it found nothing new. Others stay in the
  list until someone resolves them: they may have changed something.
- While the coordinator's chat is archived nothing starts; what was missed happens once when it is back.
- What you change holds for a run that waits in the queue, too. Switched off or deleted, a schedule takes that out.
  Threads that began stay.
- Each run is a new thread that knows its task and the workspace's notes, not what the last one found.
- Editors, and the coordinator when someone asks it, add, change, switch off and delete schedules. A workspace has at most 20.

## Messages between projects

Ask the coordinator to tell or ask another project something, and it writes to that project's coordinator. Nothing goes
before a person here has read it: the message waits above the threads, and an Editor opens it, picks the project where
its name wasn't enough, and chooses.

- **Allow once** sends this one. **Always allow** also sends what it writes there later without asking, until you take
  that back under **Other projects** in the Coordinator's settings. **Deny** drops it, and the coordinator is told.
- You can let a message go only to a project where you may write yourself, as a Participant or above. Once you may not any
  more, or once that project has another name or another one has the same, what you always allowed waits again.
- The other coordinator may answer each message once, without asking there. It is told that an agent wrote, not a person,
  and to ask its own people before it does any work for it.
- Roam's own messages between agents stay within the project: its coordinator and threads can't reach another project's
  sessions with them.

## Usage

Context shows what the project spent on models. Open it for each thread's tokens and cost, the costliest first, with the
coordinator's own and those of archived and deleted threads.

- It is counted while a thread works and at the end of each run, with what its subagents spent. Sessions from before this
  version count once they run again.
- The cost is an estimate at the models' list prices. With a subscription you pay no such amount.
- What a session spent before it was made Private stays counted. What it spends while Private is added once it is shared
  again and runs.
- A thread moved to another project takes its usage along.
- The coordinator reads the same when you ask it what something cost.

## Sessions you already have

Move a session into the coordinator's place, and it is a thread there from then on.

- Within about a minute the coordinator hears what was done in it: what it began with, what people wrote there last and
  its newest answer. It isn't woken for that. The rest it reads in the thread when it needs it.
- The session keeps its model and its folder: it gets no branch of its own, and pull requests from it aren't followed.
- One that is at work is reported once its run ends, unless that is its first; a Private one once you share it. One you
  mark as resolved right away isn't reported.

## Usage limits

A thread whose run ends at its model's usage limit goes on by itself, and so does the coordinator. The list says when.

- That is when the limit resets, where the provider says so. Else it is tried again after 5 minutes, then after 10, 20
  and 40, then each hour. After 12 tries in a row that got nowhere it is left to you, as any failure is.
- Write in the thread to have it go on now, perhaps after you gave it another model. Resolve it, or have the coordinator
  stop it, to keep it as it is.
- What can't pass by waiting, such as an empty balance, is a failure as before.
- A Private thread is left to you.

## Alerts

In the Coordinator's settings you choose what you hear of while you look elsewhere: a thread that asks something, one
that can't go on (it failed, its folder couldn't be made, or it gave up on its pull request), a pull request ready for
review, and a thread that is done. The first three are on. There are two ways, and you may use both:

- **In this browser** you get the system's own notifications from all your coordinators, while Pi is open in a tab nobody
  looks at. Browsers show them only for a page at an `https` address or on the same computer, and phones' browsers don't.
- **Sent to an address**, also with no page open:
  - A phone: install the [ntfy](https://ntfy.sh) app, subscribe to a topic with a long name nobody guesses, and give its
    address, like `https://ntfy.sh/<topic>`. Whoever knows the name can read the alerts, so a server of your own is
    safer for anything private.
  - Slack: the address of an [incoming webhook](https://docs.slack.dev/messaging/sending-messages-using-incoming-webhooks).
    For Discord, add `/slack` to a webhook's address.
  - Anything else gets `{ "title", "text", "link" }` as JSON.

An alert holds the project's and the thread's name and up to a page of the question, the answer or what went wrong, and
leads to the thread or its pull request. What happens at the same time comes in one. While the address doesn't answer it is tried again for
about an hour, and the settings say what is in the way.

- The address is as good as a password. Once saved, only its server's name is shown.
- Nothing is sent of a Private thread.
- Editors set this. An address on the server's own computer or network takes someone who may use that computer.

## Who sees and does what

Everybody in the place shares one coordinator. Who may read the chat reads the reports of all threads there, also
someone the chat's session alone was shared with. Their role in the place decides:

| Role | May |
| --- | --- |
| Viewer | read the chat, the threads and the list |
| Participant | also write in the chat and the threads, answer questions, resolve threads, change the queue, start or dismiss what is suggested, let a thread change files |
| Editor | also change the goal, the limit, the schedules, the alerts, how threads work on code, the repositories, accept a suggested setup, pause all work, start threads, change models and machines |

- **Waiting for you** is each person's own: the questions they may answer. Someone who joins after a question was asked
  isn't asked that one.
- Threads the coordinator starts belong to nobody: everybody in the place uses them by their role there.
- **A session made Private** is its people's alone while it is: the coordinator doesn't see it and hears nothing from it.
  Those who do see it find it in the list with a lock. Shared again, all of it can be read by everyone here, as in any
  session, and what it had to report is reported. A thread the coordinator started still counts for the
  limit while Private; any other Private session doesn't, as being held back by it would tell that it is there.
- **Sharing one thread** shows someone that thread and the folder it works in, and nothing else of the place. Its agent
  knows the place's goal and where the files added to it are, though, and reads and changes its notes, also when these
  people ask it to: share a thread only with people who may know all that, and change the notes.
- **Threads without a folder of their own** work in the same one, also a Private one: who may see one of them, or the
  chat, may see all files there.
- The app's list on Home shows every coordinator you can open, wherever it is.

## Limits

- A thread's own folder is no sandbox: it keeps threads apart, but an agent can still change files elsewhere.
- What the coordinator and the threads do well depends on the model: they are told how to work, not made to. Only the
  coordinator's own commands and changes to files are refused. Choose a capable one below the chat's message box: its
  threads use that too, unless one is set for them.
- Only a run whose end the plugin saw is reported. What a thread did while the plugin was off, or in another place, isn't
  pieced together: within about a minute the coordinator gets one line saying when it missed something, and is told to
  read the thread before acting on it. A thread it never heard of gets no such line; `look` lists it.
- A thread at work when Pi stops goes on by itself once Pi is back. Its agent is told when a command
  was cut off and may have run in part, and may run it again: have what isn't safe to run twice, such as a payment or a
  migration, done while you watch.
- When an update falls between a long question and its answer, a report may know only the question's start. It says so,
  and the coordinator is told to read the thread first.
- The list shows lines and marks for the newest 5,000 live threads.
- The coordinator's session keeps the folder it was made with when the place's default folder changes: change it below
  its message box.
- A coordinator's session deleted for good is made anew, empty. In the Archive it stays the coordinator's: restore it.

## For agents

`radumarias__coordinator__workspace__make({ workspace, name, goal?, location?, private? })` makes a coordinator, from any
session; a place's **Project coordinator tools** switch it off for the agents there. A coordinator's own session has
`start`, `tell`, `look`, `answers`, `read`, `message`, `stop`, `queue`, `suggest`, `decide`, `schedule`, `unschedule` and `resolve` in `radumarias__coordinator__coordinator`, a
thread has `note` and `quiet`, both have `recall`, `remember` and `forget`, and the thread asked for a setup has `propose`; `api("radumarias__coordinator__coordinator")` describes them.

## Develop

```sh
npm install --ignore-scripts
npm run format
npm run check
npm test
# the app in a real browser (a Chromium at CHROMIUM_BIN), leaving screenshots in a folder:
CHROMIUM_BIN=<chromium> COORDINATOR_SHOTS=<folder> npm run test:page
```
