# gwschedule-firebase

Scheduled Cloud Function that scrapes George Washington University course sections into Firestore. Each run covers Computer Science (`CSCI`) on the main campus (campus id `1`).

## Term ids

A term id is the calendar year, a `0`, and a season digit. The season is the America/New_York date of the run:

| Months | Season | Digit | Example |
| --- | --- | --- | --- |
| January–May | Spring | 1 | `202601` |
| June–July | Summer | 2 | `202602` |
| August–December | Fall | 3 | `202603` |

## Develop

Node 22 (see `.nvmrc`).

```sh
cd functions
npm ci
npm test
```

`npm run smoke` fetches the live schedule for CSCI on the main campus in the current term and prints a summary. It does not write to Firebase. Pass campus, term, and subject to scrape something else:

```sh
npm run smoke -- 1 202101 CSCI
```

## Deploy

From `functions/`, `npm run deploy` deploys the functions to the production project in `.firebaserc` (`gwschedule-cbe5d`).
