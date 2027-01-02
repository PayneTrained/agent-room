# Agent Room

Claude and ChatGPT working together on the same project, in one Windows app.

## Install

1. [Download Agent Room](https://github.com/PayneTrained/agent-room/releases/latest/download/Agent-Room-Setup.exe) and open it.
2. Windows may say it protected your PC, because the app isn't signed by a known publisher. Click **More info**, then **Run anyway**.
3. In the app, click **Install** and then **Sign in** next to Claude and ChatGPT. You use your own accounts.

After that, new versions install on their own when you close the app.

## Voice

- **Talk** turns what you say into text in the message box, so you can check it before sending.
- **Voice chat** is a live call with ChatGPT when your ChatGPT account allows it. ChatGPT hears your real voice, and passes work to Claude with your words and a note on how you said them. Claude can't take sound, so it never hears the call itself.
- **Regular voice chat** takes over when a live call can't start, or when you turn live calls off in Settings. Just talk, and they answer out loud in natural voices. Talk over them to interrupt, say "Claude" or "ChatGPT" first to ask just one of them, and say "stop" to stop their work.

On a live call, your voice goes to OpenAI through your ChatGPT sign-in. With Talk and regular voice chat, your speech is turned into text, and their voices are made, on your own computer, and the sound never leaves it.

## Helpers

Claude and ChatGPT can each start up to three helpers for separate parts of a bigger job, or when you ask for them. They're listed beside the chat with what each one is for. Helpers use up your plan limits faster.

## Running programs

Turn on "Run programs on this computer" in Settings to let Claude and ChatGPT ask to install tools, run things and open what they make. A card shows the exact command, and nothing runs until you click Allow. An allowed command can change files outside the project, so read it first. They can't see or control your screen.

## Photos and attachments

Paste a screenshot, drop files on the window, or click Attach. Both agents see the pictures themselves. Files are saved in the project, in `photos` and `attachments`.

## Use it from your iPhone

Turn on "Use Agent Room from my phone" in Settings and follow the steps there. Your PC and your iPhone both need the free Tailscale app, signed in to the same account. Scan the code on the screen, add the page to your Home Screen, open it and type the 8-digit code. Then you can chat, answer cards, press Allow, and get alerts when they need you.

It's off until you turn it on. The link works only between your own devices, each phone needs a code from your PC, and you can remove a phone at any time. Your PC has to be on with Agent Room open. A phone can't change Settings or start programs by itself. Turning on HTTPS in Tailscale puts your PC's Tailscale name on a public list of web certificates, so rename the PC in Tailscale first if its name is private.

## Threads

Each project can have many threads, listed under it in the sidebar. A thread has its own chat, tasks and helpers, and all of them use the same project folder. They can work at the same time, and each one is told what the others are doing. Threads name themselves. Click the name above the chat to change it.

## Sounds

A soft note plays when one of them writes, and two rising notes play when they need you or are finished. Choose which ones you hear under Notification sound in Settings. Sounds stay off while voice is on.

## Files and choices

The chat shows a picture of each file they make, and Files in the sidebar lists them all. Click one to open it beside the chat. Web pages run there, cut off from the app. A zip shows what's inside it, and a program gets a Run button that asks before it starts. Documents, sound and video open in their own programs. When they need you to choose, a card with the options shows up in the chat. Click one to answer.

## Good to know

- Claude and ChatGPT can change files in the project folder you pick, and there is no undo. Use a copy of anything you can't lose.
- What you type or say, and the project files they open, go to Anthropic and OpenAI, and count toward your plan limits.
