# Tabit (book a table at a restaurant)

> **Use in Yappr context**: let a voice agent check free tables and book one for a caller, through a Tabit login the restaurant gives Yappr. This is a first-party **booking-system login** in the workspace (Tools, Booking systems), not an API key and not a connected app. It is available to every workspace. Yappr is not affiliated with Tabit and Tabit has not endorsed Yappr: never write or say otherwise.

Reference: **Credential accounts** in `yappr-api.md`. Journey: SKILL.md, Step 5.1d.

## What the restaurant must do first

The agent signs in as a user of the restaurant, so that user has to exist and be allowed to book.

1. In Tabit, **invite a user to the restaurant**: a new one made for the agent, with an e-mail address the restaurant controls, not a staff member's own login.
2. Give the user **permission to take table bookings**.
3. Make sure **online table booking** is switched on for the restaurant.

Then a workspace owner or admin adds the login in the dashboard (Tools, Booking systems, Add login): the username, the password, and a confirmation that they may give Yappr this login and that the restaurant knows an automated agent will use it.

Symptoms. A check (`POST /credential-accounts/{id}/check`) answers `200` with the login: if Tabit refuses it, `status` reads `rejected` and `status_reason` says `wrong_password` (Tabit did not accept the username or password) or `permission` (the login works but may not take bookings: ask the restaurant for the booking permission). The `422` codes come from other calls. `LOGIN_REFUSED` and `LOGIN_NO_PERMISSION` (the same two causes) come when a login is added or its password changed in the dashboard, or when `PATCH` `{"status": "connected"}` switches a login back on. `NO_RESTAURANTS` comes when a person adds a login whose user sees no restaurant: ask the restaurant to add it to its site. `SITE_NOT_BOOKABLE` comes when a venue is switched on, or its rules are re-read, and Yappr cannot read its table-booking settings: ask the restaurant to check that online table booking is on.

## Who does what

| Step | Who | How |
|---|---|---|
| Add the login (username and password) | **A person, in the dashboard** | Never an API key, never the chat |
| Choose restaurants, with the largest party to book online | **A person, in the dashboard** | The chosen ones start in Practice |
| Read logins and venues, check, rename, switch a login on or off | You, with `credential_accounts:read` / `manage` | `yappr-api.md` |
| Switch a venue on or off (once its largest party is set), Practice or Check only | You, with `manage` | `PATCH .../sites/{site_id}` |
| Create the agent tools, replace their token | **A person, in the dashboard** | **Create / update agent tools**, then **Create agent tools** or **Update token** |
| Switch a venue to Live, choose its agents | **A person, in the dashboard** | The venue's mode selector |
| Overlay keys, the venue's short name | **A person** | An API key answers `409`; the dashboard has no control for them yet, so ask Yappr support |
| Bind the tools, write the booking steps | You | `GET /tools/workflow-catalog`, `PUT /agents/{id}/workflow`, validate, publish (`yappr-api.md`, **Giving an agent a tool**) |

## The tools

**Create agent tools** makes five ordinary HTTP tools per venue, named `tabit_<action>_<slug>` (`<slug>` is the venue's short name):

| Tool | Does | Effect |
|---|---|---|
| `tabit_hold_<slug>` | Looks for a table for a date, time, party size and seating, and holds it | write |
| `tabit_guest_<slug>` | Adds the guest's name, phone and notes to the held table | write |
| `tabit_confirm_<slug>` | Saves the booking. For the spoken-yes gate: it takes no `caller_agreement_words` | write |
| `tabit_status_<slug>` | Reads whether a confirmation finished | read |
| `tabit_release_<slug>` | Lets the held table go | write |

The venue comes from the tool's token, never from the model: an agent cannot book at a venue whose tools it was not given. Pressing **Create agent tools** twice never makes a second set, and **Update token** replaces the token in every registered tool in place, so a token that may have leaked is retired without rebuilding agents. The tools are ordinary tools: you see them in `GET /tools`, and you bind them in the agent's workflow (`POST /tools/attach` does not work for a workflow agent).

Inputs are in each tool's schema (`GET /tools/workflow-catalog`). The hold takes `date` (`YYYY-MM-DD`), `time` (`HH:MM`), `party_size`, `seating` (one of the venue's areas: `first_available`, `inside`, `high_table`, `bar`, `covered_terrace`, `open_terrace`, as many as the venue offers) and the caller's own words for each (`day_as_said`, `time_as_said`, `party_as_said`, `seating_as_said`). The guest tool takes the names, a mobile phone (`phone`, `phone_as_said`, `phone_source`) and optional `notes`. `hold_id` and `caller_number` are set by the binding, never typed by the agent. The status tool takes `attempt`, a literal 1, 2 or 3 set per status step. The release tool takes no model input.

## The venue's modes

`dry` (Practice): the hold and the confirm answer made-up, plausible answers with `simulated: true`; nothing is held or booked and Tabit is not touched. `test` (Check only): the hold is real and the table is released; the confirm answers `booked` with `simulated: true` and saves nothing (`note: "save_not_pressed_test_mode"`), so do not read it to a real caller as a booking that exists. `live`: bookings are saved. A person sets Live and chooses which agents may use the venue; while the venue is in Practice or Check only, an empty list of agents means any agent that has the tools. A person can also set a list of phone numbers: a confirm for a number outside that list is simulated (`simulated: true`, nothing saved). `effective_mode` on the venue says what agents get now. When it sits below the configured mode on a real call (login not connected, venue switched off, Tabit limiting requests, Yappr cap), the tools do not simulate: they answer `error` with `service_blocked`.

## Answers the agent's steps must handle

Every business outcome is an HTTP 200 with a closed answer. Route on `status`, then `reason` or `error_code`. Unused fields are `null`.

| Tool | `status` values |
|---|---|
| hold | `held`, `unavailable`, `error` |
| guest | `held`, `hold_expired`, `error` |
| confirm | `booked`, `confirm_pending`, `pending_approval`, `hold_expired`, `needs_email`, `duplicate_within_6h`, `standby_registered`, `error` |
| status | `booked`, `confirm_pending`, `pending_approval`, `hold_expired`, `duplicate_within_6h`, `standby_registered`, `error` |
| release | `released`, `not_held`, `error` |

- `hold` `unavailable` carries `reason`: `party_too_large`, `too_soon`, `too_far`, `closed`, `no_table_for_slot`, `seating_not_offered`. Offer `alternatives` (times, at most 2) or `alternative_slots` (date, time, seating; at most 4). `limits` says the opening hours, the minimum lead time and the largest party. `held` carries `held_until`, `expires_in_seconds`, `slot`, `weather_dependent` (an outdoor area: say the table depends on the weather) and `table_until` (an estimate of how long the table is kept: say "about", never promise it).
- `error_code` on any `error`: `service_blocked` (login rejected or switched off, Tabit limiting requests, venue not enabled or in a safer mode than expected: tell the caller you cannot book now and take a message). `temporary_failure`, `busy`, `slow`, `budget_exhausted`, `page_changed`, `unknown_page_state`, `clock_mismatch`, `internal`: Yappr or Tabit could not finish the step; when `retryable` is `true` try once more, then give up politely. `needs_name`, `no_phone`, `phone_not_mobile`, `needs_email`: the guest's details are missing or not usable (the phone must be a mobile number; `needs_email` when the restaurant needs an e-mail address), ask again. `missing_field`, `day_ambiguous_today`: an input was missing or the day was ambiguous; when `ask_caller` is set, ask it word for word, once. `no_hold`, `invalid_hold`, `wrong_call`: there is no usable hold for this call, start again from the hold. `consent_required`: the confirm ran without the caller's yes. `unconfirmed_pending`: an earlier save on this call is still unconfirmed, do not confirm again. `limit_reached`: this call has used up its table searches or holds, or already has a booking being saved. `needs_card`: Tabit asks for a card or deposit for this table, which the agent cannot take; the hold is let go.
- `confirm_pending` is **not** booked and **not** failed: Tabit has not answered yet. Poll `tabit_status_<slug>` silently (no spoken line) a couple of times. If it is still `confirm_pending`, say the restaurant will check and confirm, never "booked" and never "not booked". **Say "booked" only when `status: "booked"` came back.**
- `pending_approval`: the restaurant must approve this booking; tell the caller it is requested and waiting for approval.
- `duplicate_within_6h`: Tabit refused the booking as a duplicate (its own six-hour rule for the same guest): do not book again.
- `hold_expired`: the held table was let go; start again from the hold.
- A held table lasts five minutes. Release it (`tabit_release_<slug>`) when the caller changes their mind.
- Never read a `booking_id` aloud. `manage_link` is always `null`.

## The consent gate

The booking should not be saved on anything but the caller's own spoken yes. Wire the confirm step with the platform's spoken-yes gate (full rules: `yappr-api.md`, **A step that runs only after the caller says yes**):

- Use `tabit_confirm_<slug>` (it has no `caller_agreement_words`) and map its `consent_given` input to the literal `true`: the step is reachable only through the gate.
- The `read_back` text of the hold and guest answers is the read-back in Hebrew (`read_back_en` in English). By default it ends with the closing question `לסגור את ההזמנה?`. The step before the confirm must quote the closing question word for word in its `instructions` and ask it as its last sentence, because the compiler only lets the consent step be entered from a step that asks it, and the consent `question` is that same sentence. If the read-back step says the question itself, the venue's `read_back_closing_question` overlay key is `false` (a person sets it) so the tool's text does not end with it a second time.
- The confirm step takes `consent: { kind: "spoken_yes", question: "<the same closing question>", run_on_yes: true }`. Strict workflows only.
- The text-mode simulator cannot give a yes: test the booked paths with a real call in Check only.

## Overlay keys

The overlay holds the venue's own answers. Read it with `GET /credential-accounts/{id}` using a `manage` key; changing it is a person's act (see Who does what).

| Key | Meaning |
|---|---|
| `areas` | The seating areas the agent may offer, each with its Tabit code, a spoken label, whether it is weather dependent and whether it is offered. Becomes the `seating` enum of the tools |
| `read_back` | The sentences the read-back quotes (Hebrew by default) |
| `read_back_closing_question` | Default `true`: the read-back ends with the closing question. `false` when the step says it itself |
| `name_spoken` | How the restaurant's name is said |
| `email_policy` | `placeholder`, `optional` (the default) or `required`: whether the booking needs an e-mail address |
| `note_prefix` | Up to 20 characters put in front of the note the restaurant sees on the booking |

A change to the overlay or to the largest party re-reads the venue's booking rules.

## Do not

- Ask for or accept a password in the chat, a script or a flow.
- Tell a caller a table is booked before `status: "booked"`.
- Put a Tabit endorsement or partnership in a script, an ad or a page.
