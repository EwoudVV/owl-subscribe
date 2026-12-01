# owl subscribe

[slick](https://github.com/3kh0/slick) plugin that subs you to your [owl](https://github.com/hackclub-community/owl) posts when they get approved, so you don't have to go find them and press get reply notifications every time

it all runs in your own slack client so owl doesn't need to know who you are

## install

paste this into install from url in slick's plugin settings, then turn on Owl Subscribe

```
https://raw.githubusercontent.com/EwoudVV/owl-subscribe/main/OwlSubscribe.js
```

there's also [OwlSubscribe.js](OwlSubscribe.js) for the browser extension and [OwlSubscribe.user.js](OwlSubscribe.user.js) for the userscript but i haven't tried those

## using it

just post with owl like normal. if slick was closed when your post got approved it'll catch up when you open it

if you don't want it for every post, turn off auto-subscribe in the plugin settings and you'll get a button in owl's popup instead (not in owl's dm though)

if you posted from your phone or somewhere without slick, add the number in the plugin settings. before build 157 the list is in its own tab in preferences

## privacy

your confession number gets saved on your device with your slack id, some timestamps and sometimes where the post is. **anyone who can read your slick files could use that to tell which post is yours**

it gets deleted after you're subbed, 7 days after it's rejected, or after 30 days. you can also delete it yourself. it never saves your confession or reply key

slack can still tell you subbed, same as if you pressed the button

## does it work

mostly tested on mac with slick 156 and 164. it subbed me to a real approved post i added by hand, and fake owl popups work. i haven't tried a real post from submitting to approval yet, or owl's real dm. replies from before you got subbed might not show as unread

slack or owl could change something and break it. if that happens make an issue, just don't put your confession, number or reply key in it

## building

needs bun, node 24 and a [slick checkout](https://github.com/3kh0/slick/blob/main/DEVELOPMENT.md) with `bun install` done. run this in the slick folder, it ends up in `dist/plugins`

```sh
bun run build:plugin /path/to/owl-subscribe/src/OwlSubscribe
```

## credits

the popup reading is based on OwlMode from [taut](https://github.com/jeremy46231/taut). idea came from people in #confessions-meta and #slick

not an official owl or slick thing. [GPL-3.0](LICENSE)
