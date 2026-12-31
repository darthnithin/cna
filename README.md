# The Campaign for North Africa

CNA is a game engine for *The Campaign for North Africa*, SPI’s 1979 board game about the war in North Africa from 1940 to 1943. The goal is for two agents to play an entire campaign, one commanding the Axis and the other the Commonwealth, without a physical board or a human referee.

Suppose a commander wants to send fuel to a tank battalion near Tobruk. The commander chooses how much fuel to send, which trucks to use, and which route to take. The engine has to know whether the trucks can get through, how much fuel they burn on the way, and what’s left to unload when they arrive.

## Goals

- **Run the whole game.** Set up each of the eight scenarios, handle reinforcements and supply, resolve combat on land, at sea, and in the air, and determine the winner.
- **Enforce the rules on the map.** Check orders against terrain, hexside crossings, stacking limits, and enemy zones of control. Explain why an illegal order failed and leave the game state unchanged.
- **Preserve fog of war.** Give each commander only the information their side is entitled to. Finding out what’s across the next ridge should take reconnaissance.
- **Make games reproducible.** Record orders and die rolls so a game can be replayed turn by turn. Where the rules leave room for interpretation, document the ruling and its source.
