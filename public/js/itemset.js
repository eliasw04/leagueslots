// A build's items as an item set for the League client. The client reads an item set from the clipboard
// (Collection → Items) in the shape it exports itself:
//   { title, associatedMaps: [map number], associatedChampions: [champion number],
//     blocks: [{ type: "<name of the block>", items: [{ id: "<item id>", count: 1 }] }] }
// Map 11 is Summoner's Rift, the map LeagueSlots rolls for. Runes and spells cannot be handed over this way.
// This file knows nothing about the page, so the tests can read it too (test/pages.test.js).
//
// spin: one pick as the page holds it (champion, position, spinType, build or guide).
// label(part): the name of a block in the visitor's language; parts: starter, core, fourth, boots, optional,
//   situational, alt (other common cores, numbered).
// championKey: the champion's number in Riot's data (for picks that do not carry it themselves).
// → the item set, or null where the pick has no items to hand over.
export function itemSet(spin, { label, positionName, championKey = null }) {
  const b = spin?.spinType === 'gold' ? spin.build : spin?.guide;
  if (!b?.core?.length) return null;
  const block = (type, list) => ({ type, items: (list || []).filter((it) => it?.id != null).map((it) => ({ id: String(it.id), count: 1 })) });
  const blocks = [
    block(label('starter'), b.starter),
    block(label('core'), b.core),
    block(label('fourth'), b.fourth),
    block(label('boots'), b.boots),
    block(label('optional'), b.optional),
    block(label('situational'), b.situational),
    ...(b.alts || []).map((a, i) => block(`${label('alt')} ${i + 1}`, a.items)),
  ].filter((x) => x.items.length);
  if (!blocks.length) return null;
  const key = Number(spin.champion.key ?? championKey);
  return {
    title: `LeagueSlots - ${spin.champion.name} (${positionName})`,
    associatedMaps: [11],
    associatedChampions: Number.isInteger(key) && key > 0 ? [key] : [],
    blocks,
  };
}
