<!-- agent-pair-workflow:party -->
## Party Board

You run in a Herdr terminal with `quest` installed. End every turn by posting your report, so the
user sees what you did and what you need when they come back. A helper started by another session
(`hc get $HC_TERMINAL_ID` shows a `parent`) skips this and reports to its lead with `hc send`.

    echo '{"summary":"<one line>","cards":[...],"resolved":[...]}' | quest publish

- A card is something only the user can do: `{"key":"db-push","rank":"S","title":"Approve the db push"}`.
  `S` = you are blocked on them; `A` = needed soon; `!` = a heads-up they must know.
- Each publish is your full current list: repeat open cards; one left out shows as dropped. Same
  `key` for the same need; bump `"rev": 2` when the ask changes. Put done keys in `resolved`.
- Nothing needs the user: `quest clear`. Never put secrets in cards.
