# Catch-up tools

Build an FTT flight file after the fact, for a training flight that was not logged in the app. The flight file opens in FTT with **Open file**, and is finished on the review screen like any other flight.

Inputs:
- **G1000 data logs** (`log_YYMMDD_HHMMSS_XXXX.csv` from the MFD's SD card), one row per second.
- **The pilot's logbook line** for the flight (times, hood time, approaches, remarks).
- **The instructor**, for what no data shows: EPs given, ground topic, checklist use, grades, notes.
- **The app data file** (roster, aircraft, instructor profile). It is private and is never part of this repo.

## What the data log shows

| Detected | How |
|---|---|
| Takeoffs and landings, with runway | IAS crossing 55 kt, runway from the ground track (`runwayFor`) |
| Simulated power loss | Torque < 400 ft-lb for ≥ 25 s, ≥ 1,000 ft AGL, ≥ 400 ft lost, glide ≤ 112 KIAS or AP disconnect, no landing within 3 min. Also reports a nearest-airport selection (active waypoint changes to an airport). |
| Autopilot disconnect failure | AP disconnect with the power up, AP back on 15–90 s later |
| GPS approaches | Active waypoint = IAF/IF of a CIFP approach, then the runway waypoint near that airport. Mode from AP state and FD modes; end = straight in, circle to land, low approach/go-around |
| ILS / LOC on green needles | LOC lateral mode; airport and approach from CIFP runways aligned with the course; ILS if GS mode was used |
| Missed approach / go-around | GA mode |
| Radial tracking | VOR lateral mode; station from the tuned frequency, else the VOR whose radial stays constant; inbound/outbound split at station passage |
| DME arcs | Constant distance from the tuned VOR (±0.7 NM) while the radial sweeps ≥ 25°, track perpendicular to the radial, HSI on NAV |
| Holds | Two passages of a fix 2–8 min apart with a course reversal, a straight leg ≥ 30 s, flown off the fix (HSI on NAV or the fix active); not in a traffic pattern |
| Steep turns | Bank ≥ 40° for ≥ 15 s, ≥ 270° of turn, > 1,500 ft AGL |
| Slow flight, stalls | IAS ≤ 85 kt level for ≥ 45 s; IAS < 68 kt followed by a pitch break (not yet seen in a test flight) |

Not in the data: EPs given by callout (fires, chip light, fuel pressure, flap problems), takeoff and landing technique, simulated failures that leave no trace, checklist use, the ground topic and grades.

Locations use FTT's own place rules (`lib/gps.js`). Times use the offset recorded in the log, so they are local wherever the flight was.

## Use

1. **Find the flight and its time window:**
   ```
   node tools/catchup/scan.mjs path/to/log_*.csv
   ```
2. **Write a job file** (private, outside the repo):
   ```json
   {
     "appData": "FTT App Data.json",
     "logs": "data_log",
     "out": "catchup",
     "flights": [
       { "trainee": "LASTNAME", "tail": "N000XX", "date": "2026-10-27", "quarterly": true, "defaults": true,
         "logbook": "the pilot's logbook line, for the record",
         "ownNav": ["KXXX"],
         "sorties": [ { "files": ["log_261027_172806_KXXX.csv"], "window": ["17:35", "18:47"], "hours": 1.0, "hoodHours": 0.8 } ],
         "add": [
           { "after": "missed", "entry": { "type": "hold", "fix": "XXX VOR", "nav": "green" } },
           { "before": "approach:KXXX", "entry": { "type": "failure", "system": "pilot PFD", "action": "fail", "pp": false } },
           { "at": "18:40:19", "entry": { "type": "failure", "system": "autopilot disconnect", "action": "fail", "pp": false } } ],
         "notes": ["anything to remember for the review"] }
     ]
   }
   ```
   - **`hours`:** the flight time for each sortie (the logbook figure).
   - **`hoodHours`:** the logbook's hood time. The hood runs from that point to landing. Leave it out for a whole-flight hood, or use `"hood": "none"`.
   - **`defaults: true`:** normal takeoffs and landings; everything else is left for the review screen (grades default to M).
   - **`ownNav`:** airports where an approach without a loaded IAF was flown pilot nav.
   - **`add`:** entries the data cannot show, placed by time, after the missed approach, or before an airport's approach.
   - **`hood: "none"`** on a sortie: a contact leg. Approaches on it go on the contact (VFR) side.
   - **`hours92`:** the hours from the trainee's logbook line, which govern the form: `{ "contactDay", "contactNight", "hoodDay", "hoodNight" }`. The total is the sum of the sortie `hours`.
   - **`g1000Off`:** G1000 check items to leave off, as patterns matched against the item label (e.g. `"^Hold"`, `"ILS on raw data"`).
   - **`goesBy`:** the name used in the narrative when it differs from the roster's.
   - **`restrictBox`:** the restrictions checkbox, `none`, `nochange` (default) or `reviewed`. **`restrictText`** defaults to `On File`.
   - **`night`:** optional. By default a flight counts as a night flight when more than half the airborne time is after sunset.
3. **Build:**
   ```
   node tools/catchup/build.mjs job.json
   ```
   Writes `<LAST> FTT <YYYYMMDD> Flight.json` (open it in FTT) and `<LAST> FTT <YYYYMMDD> Review.md`. The review file has:
   - the timeline, with the source of each entry and the data detail
   - the open questions
   - **FTT G1000 checks:** the app's own review (lib/g1000.js, lib/g1000ops.js, lib/g1000ifr.js, lib/limits.js), run with the
     app's default choices: ACS grades, flight-manual limits and speeds, the Caravan approach SOP, autopilot limits, and the IFR route
     sentence (only when the catch-up didn't already write the nav work). ✓ items are written into the file, ○ are available but off,
     ℹ is information only. Because it is the same code, any rule changed in the app applies here too.
   - a preview of the comments

FTT computes the contact/hood and day/night hours from the segment log in the file, the same way it does for a flight logged in the air.
