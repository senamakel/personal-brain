/** Slack writes emoji as names. These are the common ones; a workspace's own and rare ones keep their name. */
const NAMES = `+1 👍 thumbsup 👍 -1 👎 thumbsdown 👎 smile 😄 smiley 😃 grinning 😀 grin 😁 laughing 😆 joy 😂 rolling_on_the_floor_laughing 🤣 sweat_smile 😅
slightly_smiling_face 🙂 upside_down_face 🙃 simple_smile 🙂 wink 😉 blush 😊 innocent 😇 heart_eyes 😍 star-struck 🤩 kissing_heart 😘 yum 😋 stuck_out_tongue 😛 stuck_out_tongue_winking_eye 😜
thinking_face 🤔 neutral_face 😐 expressionless 😑 face_with_rolling_eyes 🙄 smirk 😏 relieved 😌 pensive 😔 sleeping 😴 sunglasses 😎 confused 😕 worried 😟 white_frowning_face ☹️ slightly_frowning_face 🙁
open_mouth 😮 flushed 😳 pleading_face 🥺 cry 😢 sob 😭 scream 😱 weary 😩 tired_face 😫 rage 😡 angry 😠 exploding_head 🤯 hugging_face 🤗 saluting_face 🫡 melting_face 🫠 face_palm 🤦 facepalm 🤦 shrug 🤷
wave 👋 raised_hands 🙌 clap 👏 pray 🙏 handshake 🤝 muscle 💪 ok_hand 👌 v ✌️ crossed_fingers 🤞 point_up ☝️ point_down 👇 point_right 👉 point_left 👈 raising_hand 🙋 eyes 👀 brain 🧠
heart ❤️ blue_heart 💙 green_heart 💚 yellow_heart 💛 purple_heart 💜 orange_heart 🧡 broken_heart 💔 fire 🔥 sparkles ✨ star ⭐ star2 🌟 zap ⚡ boom 💥 100 💯 tada 🎉 confetti_ball 🎊 balloon 🎈 birthday 🎂 gift 🎁 trophy 🏆
rocket 🚀 white_check_mark ✅ heavy_check_mark ✔️ ballot_box_with_check ☑️ x ❌ warning ⚠️ no_entry ⛔ question ❓ exclamation ❗ bangbang ‼️ rotating_light 🚨 bulb 💡 bell 🔔 mega 📣 loudspeaker 📢 lock 🔒 key 🔑
memo 📝 calendar 📆 date 📅 clock1 🕐 hourglass ⌛ chart_with_upwards_trend 📈 chart_with_downwards_trend 📉 bar_chart 📊 email 📧 phone ☎️ computer 💻 link 🔗 pushpin 📌 round_pushpin 📍 bug 🐛 wrench 🔧 hammer 🔨 package 📦 moneybag 💰
coffee ☕ beer 🍺 beers 🍻 pizza 🍕 sunny ☀️ earth_africa 🌍 earth_americas 🌎 airplane ✈️ house 🏠 palm_tree 🌴 skull 💀 robot_face 🤖 ghost 👻 see_no_evil 🙈 dog 🐶 cat 🐱 arrow_right ➡️ arrow_left ⬅️ arrow_up ⬆️ arrow_down ⬇️`
const EMOJI = new Map<string, string>()
for (const [, name, emoji] of NAMES.matchAll(/(\S+) (\S+)/g)) EMOJI.set(name, emoji)

export const withEmoji = (text: string) =>
  text.replace(/:([a-z0-9_+'-]+):(?::skin-tone-\d:)?/g, (all, name) => EMOJI.get(name) ?? all)
