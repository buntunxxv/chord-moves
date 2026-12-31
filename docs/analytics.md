# Visits, sources and progressions built

Events go to the `chord_moves_events` table in Supabase (`event_type`, `meta`,
`created_at`). Code: `src/analytics/visits.js`.

| Event | When | `meta` |
| --- | --- | --- |
| `page_visit` | A page is opened, once per page per load. Reloads don't count. | `path`, `landing` (first page of the load), source |
| `progression_built` | A visitor's progression reaches 2 chords, and again at 4. | `chords` (2 or 4), `how` (`chords`, `template`, `import`), `first` (first time this load), source |

Source is `source`, plus `campaign` and `content` when the link had them. It
comes from the link's tags, then the referring site, then `direct`.

## Links

Tag every link you publish. YouTube's phone app often sends no referrer, so an
untagged tap there looks `direct`, as does typing the address shown on screen.

    https://tools.kyndalearning.co.uk/chordmoves?utm_source=youtube&utm_campaign=pilot&utm_content=v1

Change `v1` per video (`v2`...) and per Short (`v1-short1`...). Tags also work
on chordmoves.co.uk.

## Limits

- These are visits, not people: no cookie, stored id or personal data is used,
  so the same person returning tomorrow is a second visit.
- Only the live site counts, for every event. Previews, localhost and automated
  browsers don't. The older events (upgrade, demo, Rhythm Dice) gained this
  filter later (see git log), so their earlier counts include test runs.
- After a reload the visit isn't counted again, but `first` starts afresh.

## Pilot report

```sql
select
  coalesce(meta->>'content', '(untagged)') as video,
  count(*) filter (where event_type = 'page_visit' and meta->>'path' = '/chordmoves') as tool_visits,
  count(*) filter (where event_type = 'progression_built' and meta->>'chords' = '2' and meta->>'first' = 'true') as chose_a_move,
  count(*) filter (where event_type = 'progression_built' and meta->>'chords' = '4' and meta->>'first' = 'true') as built_four_chords
from chord_moves_events
where event_type in ('page_visit', 'progression_built')
  and meta->>'source' = 'youtube'
group by 1
order by 2 desc;
```

For every source, swap the first column for `meta->>'source'` and drop the
`source` filter.
