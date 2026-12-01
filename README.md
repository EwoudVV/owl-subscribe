# owl subscribe

a [slick](https://github.com/3kh0/slick) plugin for the hack club slack. when your [owl](https://github.com/hackclub-community/owl) confession gets approved, it turns on reply notifications for the thread so you don't have to find it and do it yourself.

it all runs in your own slack client. owl doesn't change, there's no extra server, and nothing gets posted.

## install

**desktop** (recommended)

1. open slick's settings and go to where you install plugins (it's under plugins or install plugins, depending on your version)
2. paste this link and press **Install from URL**:

   ```
   https://raw.githubusercontent.com/EwoudVV/owl-subscribe/main/OwlSubscribe.js
   ```

3. turn on **Owl Subscribe** in plugins

slick updates plugins installed from a link by itself, unless you turned that off.

**browser extension or userscript** (not tested yet)

- extension: download [OwlSubscribe.js](OwlSubscribe.js) and use **Install plugin file...** in the plugins tab under the slick toolbar button. chromium also needs **Allow User Scripts** turned on. it won't work with the firefox add-ons version of slick, use the self-hosted one
- userscript: install [OwlSubscribe.user.js](https://raw.githubusercontent.com/EwoudVV/owl-subscribe/main/OwlSubscribe.user.js) in violentmonkey next to slick
- reload slack after installing

## how it works

1. when owl shows your confession number after you submit, the plugin saves it (you can turn this off)
2. it watches #confessions, #meta and #confessions-log for that number, and only trusts messages from owl
3. once it's approved, it subscribes you, checks that it worked, then deletes the number

if slick was closed, it catches up when you open it again. while something is pending it also checks every 10 minutes.

don't want that for every post? turn off **Auto-subscribe to Owl posts you create** in the plugin's settings. then nothing gets saved unless you press **Subscribe me if it's approved** in owl's popup, or add the number yourself. turning it off doesn't remove numbers already on your list. owl's dm doesn't have the button, so add those yourself.

you can see, add or remove pending numbers in the plugin's settings. on slick builds before 157 they're in an **Owl Subscribe** tab in preferences. add a number yourself if:

- you used `/owl` on your phone, or somewhere without slick
- you submitted in owl's dm while slick was closed
- your confession was taken down and reposted after you were subscribed

## privacy

please read this part.

- **a saved number links you to your confession.** it's stored in slick's normal plugin storage on your device, so anyone who can read those files can see it
- it saves the number, your slack member id, some timestamps, and where the post is if subscribing needs a retry. it never saves your confession text or reply key
- numbers get deleted once you're subscribed, 7 days after a rejection, or after 30 days. you can delete them sooner in settings
- slack's servers know you subscribed, same as if you pressed the button yourself
- other plugins, backups or anything else on your device could still keep their own copies of things

so it doesn't tell owl anything new, but don't treat it as a guarantee that you're anonymous.

## what's tested

on desktop slick builds 156 and 164 on a mac:

- installing it from the link above
- finding a real approved confession, subscribing to it and deleting the number
- reading the number from a fake owl popup shown in slack's real popup component, and not saving the reply key
- turning auto-subscribe off and on, and using the popup button when it's off

not tested yet: a real submission all the way to a live approval, owl's real dm, and the browser versions. there are unit tests for the rest. replies from before you were subscribed might not show up as unread.

it uses slack features that aren't documented, so a slack or owl update could break it. if it does, please open an issue, but **don't put your confession number, text or reply key in it**.

## build it

you need bun, node 24 and a [slick checkout](https://github.com/3kh0/slick/blob/main/DEVELOPMENT.md) that you've run `bun install` in. from the slick folder:

```sh
bun run build:plugin /path/to/owl-subscribe/src/OwlSubscribe
```

the files end up in slick's `dist/plugins`. to run the tests, from this folder:

```sh
node --experimental-strip-types --test src/OwlSubscribe/*.test.ts
```

## credits

- reading owl's confirmation is based on OwlMode from [taut](https://github.com/jeremy46231/taut) (GPL-3.0)
- built for [slick](https://github.com/3kh0/slick) (GPL-3.0)
- the idea came from people in #confessions-meta and #slick

this isn't an official owl or slick project. licensed under [GPL-3.0](LICENSE).
