/**
 * Fun sports-commentary-style messages for the event log.
 * Each event type has multiple variants — one is picked at random.
 */

function pick<T>(arr: T[]): T {
  return arr[Math.floor(Math.random() * arr.length)];
}

export function commentRotate(name: string, dir: string): string {
  return pick([
    `${name} swivels to ${dir} — new angle, new danger!`,
    `${name} cranks the turret to ${dir}. Someone's in trouble.`,
    `${name} pivots to ${dir}. The barrel speaks volumes.`,
    `${name} rotates to ${dir} — lining up something nasty.`,
    `${name} faces ${dir} now. Strategic repositioning!`,
    `${name} turns to ${dir}. Eyes on the prize.`,
    `${name} snaps to ${dir} — the arena just got tense.`,
  ]);
}

export function commentRoll(name: string, d1: number, d2: number): string {
  const total = d1 + d2;
  if (d1 === d2) {
    return pick([
      `${name} rolls double ${d1}s! The crowd goes wild!`,
      `${name} throws matching ${d1}s — destiny has spoken!`,
      `${name} lands twin ${d1}s. Symmetry is beautiful.`,
    ]);
  }
  if (total >= 10) {
    return pick([
      `${name} rolls ${d1} and ${d2} — big numbers, big plays!`,
      `${name} throws ${d1} & ${d2}. That's a power roll!`,
      `${name} gets ${d1}, ${d2} — loaded and dangerous!`,
    ]);
  }
  if (total <= 4) {
    return pick([
      `${name} rolls ${d1} and ${d2} — not much to work with!`,
      `${name} gets ${d1} & ${d2}. Gonna need some creativity here.`,
      `${name} throws ${d1}, ${d2}. Small dice, big brain time.`,
    ]);
  }
  return pick([
    `${name} rolls ${d1} and ${d2}. Let's see the plan.`,
    `${name} throws ${d1} & ${d2} — the options are open.`,
    `${name} gets ${d1}, ${d2}. Decisions, decisions...`,
    `${name} rolls ${d1} and ${d2}. Game on!`,
  ]);
}

export function commentFireHit(
  attacker: string,
  victim: string,
  die: number,
  diceValue: number
): string {
  return pick([
    `💥 ${attacker} NAILS ${victim} with a ${diceValue}-range shot! Devastating!`,
    `💥 BOOM! ${attacker} connects with ${victim}! Die ${die} = pure destruction!`,
    `💥 ${attacker} fires die ${die} (${diceValue}) — DIRECT HIT on ${victim}! Ouch!`,
    `💥 What a shot! ${attacker} slams ${victim} from ${diceValue} cells out!`,
    `💥 ${victim} takes a shell from ${attacker}! That's gonna leave a mark!`,
    `💥 ${attacker} pulls the trigger and ${victim} pays the price! ${diceValue}-cell snipe!`,
    `💥 KABOOM! ${attacker} lights up ${victim}! The crowd is on their feet!`,
    `💥 ${attacker} delivers a ${diceValue}-cell masterpiece right into ${victim}!`,
  ]);
}

export function commentFireMiss(
  name: string,
  die: number,
  diceValue: number
): string {
  return pick([
    `${name} fires die ${die} (${diceValue}) into the void. Swing and a miss!`,
    `${name} pulls the trigger — ${diceValue} cells of nothing but air.`,
    `${name} sends a ${diceValue}-range shot into empty space. Awkward.`,
    `${name} fires die ${die} (${diceValue}) — the shell flies lonely into the night.`,
    `Pew pew! ${name} misses with die ${die}. The arena yawns.`,
    `${name} wastes a shot (${diceValue}) — nobody home at that range.`,
    `${name} blasts die ${die} (${diceValue}) into nothingness. Better luck next time!`,
  ]);
}

export function commentMove(
  name: string,
  die: number,
  diceValue: number,
  from: { x: number; y: number },
  to: { x: number; y: number }
): string {
  return pick([
    `${name} rolls out ${diceValue} cells — (${from.x},${from.y}) to (${to.x},${to.y})!`,
    `${name} advances ${diceValue} with die ${die}. New position: (${to.x},${to.y}).`,
    `${name} repositions to (${to.x},${to.y}) — ${diceValue} cells of tactical movement!`,
    `${name} dashes ${diceValue} cells to (${to.x},${to.y}). Can't hit what you can't find!`,
    `${name} slides ${diceValue} to (${to.x},${to.y}). Smooth operator.`,
    `${name} hustles to (${to.x},${to.y}) — ${diceValue} cells of pure hustle!`,
  ]);
}

export function commentEliminated(name: string): string {
  return pick([
    `☠️ ${name} is OUT! Zero points — ejected from the arena!`,
    `☠️ ${name} hits rock bottom! Eliminated with 0 points!`,
    `☠️ AND ${name} IS GONE! The arena claims another victim!`,
    `☠️ ${name} has been destroyed! Nothing left but scrap metal!`,
    `☠️ Game over for ${name}! Eliminated from the battlefield!`,
  ]);
}

export function commentGameStart(count: number, firstName: string): string {
  return pick([
    `🚀 ${count} tanks enter the arena! ${firstName} leads off — LET'S GO!`,
    `🚀 The battle begins! ${count} tanks, one arena, zero mercy! ${firstName} is up first!`,
    `🚀 ${count} war machines locked and loaded! ${firstName} fires up first!`,
    `🚀 Arena doors sealed! ${count} tanks ready to rumble! ${firstName} takes the first turn!`,
  ]);
}

export function commentGameEnd(winner: string, score: number): string {
  return pick([
    `🏁 Game over! ${winner} takes the crown with ${score} points!`,
    `🏁 That's a wrap! ${winner} wins it all — ${score} points of glory!`,
    `🏁 The dust settles... ${winner} stands victorious with ${score} points!`,
    `🏁 Final whistle! ${winner} clinches victory at ${score} points!`,
  ]);
}

export function commentTurnSkip(name: string): string {
  return pick([
    `⏭️ ${name} ran out of time! Turn skipped — keep up the pace!`,
    `⏭️ Clock's up for ${name}! Moving on to the next tank!`,
    `⏭️ ${name} took too long — turn forfeited! The arena waits for no one!`,
    `⏭️ Time out! ${name} loses the turn. Gotta be faster than that!`,
  ]);
}

export function commentTeamRoll(teamLabel: string, name: string, d1: number, d2: number): string {
  return pick([
    `${teamLabel} TEAM rolls ${d1} & ${d2} for ${name} — shared dice, shared fate!`,
    `${teamLabel} team's dice: ${d1} and ${d2}, thrown by ${name}. The whole team feeds on these!`,
    `${name} rolls for the ${teamLabel} team — ${d1} & ${d2} hit the shared pool!`,
    `${teamLabel} TEAM dice are in: ${d1}, ${d2}. Teamwork starts now!`,
  ]);
}

export function commentTeamWin(teamLabel: string): string {
  return pick([
    `🏁 ${teamLabel} TEAM WINS! Enemy squad wiped off the map!`,
    `🏁 Total domination! ${teamLabel} team eliminates every last enemy tank!`,
    `🏁 ${teamLabel} TEAM conquers the arena — the enemy roster is empty!`,
    `🏁 VICTORY for the ${teamLabel} team! Not a single enemy tank remains!`,
  ]);
}

export function commentGameStartTeam(rulesCount: number, llmCount: number, firstName: string): string {
  return pick([
    `⚔️ TEAM BATTLE! ${rulesCount} vs ${llmCount} — ${firstName} leads off for the RULES team!`,
    `⚔️ The squads assemble! RULES ${rulesCount} vs LLM ${llmCount}. ${firstName} takes the first turn!`,
    `⚔️ Team battle begins! ${rulesCount} red vs ${llmCount} blue... ${firstName} fires first!`,
  ]);
}

export function commentRegister(name: string): string {
  return pick([
    `🛡️ ${name} enters the arena! A new challenger approaches!`,
    `🛡️ ${name} has joined the battle! The arena trembles!`,
    `🛡️ Here comes ${name}! Another tank ready for war!`,
    `🛡️ ${name} rolls in! The competition just got fiercer!`,
  ]);
}
