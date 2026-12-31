# Holy Cog

An auto-battler on gears for 2 to 4 players (browser prototype). Buy Heaven and Hell cards, arrange them on your gear, then watch two gears fight tooth by tooth.

- `engine.js`: rules, bots and every card's cost, attack and health. Change balance here.
- `art.js`: card frames, card art and gears, all drawn in code.
- `app.js`: shop, fight animation, sound and online play. One player's browser hosts the game.
- `vendor/mqtt.min.js`: MQTT.js (MIT), used to pass messages through free public relays. Don't type anything private as a nickname.

The earlier turn-based card version is saved under the tag `turn-based`.
