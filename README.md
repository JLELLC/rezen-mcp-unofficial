# reZEN MCP Unofficial

> [!WARNING]
> ## This is NOT an official Real Brokerage product
>
> **This is not an official Real Brokerage product. It is an independent, unofficial tool and is not affiliated with, endorsed by or supported by Real Brokerage (The Real Brokerage Inc.) or reZEN. Use at your own risk.**
>
> It was built by a Real agent for other Real agents. It uses the same reZEN API key that Real lets every agent create in reZEN. Real does not offer support for it.
>
> **Your key, your account, your business only.** You must accept Real's API License Agreement when you create your reZEN API key. Use this tool only with your own key, for your own account and your own business. Never share your key. Real can change or end API access at any time.

A small connector that lets Claude look up your Real Brokerage reZEN account: your deals, listings, checklists, cap and downline network. It can reach everything your reZEN API key can reach. **You decide what it may do in your AI app's own connector settings**, one tool at a time. The few tools that touch payouts or account access also ask for your approval every single time they're used. Any Real agent can run their own copy with their own key: nothing in the code is tied to one agent, team or office. You host your own copy, free, on your own Cloudflare (or Vercel) account, with your own reZEN API key. Nobody else ever holds your key.

## What it can do

Every tool does one thing, and each is labeled for MCP clients as read-only, a change, or something that can't be taken back. That means you can switch any single tool on or off in Claude (**Settings > Connectors > reZEN**) or in any other MCP client.

### Choosing what the AI may do

You don't need to touch Vercel to change permissions. Every tool is offered, and you pick what's allowed in your AI app:

- **Claude:** **Settings > Connectors > reZEN**. Each tool has its own switch: always allow, ask every time, or off. You can also set a whole group at once (read-only tools, write tools).
- **Other MCP apps:** use that app's tool permission settings. Every tool carries standard labels (read-only, changes things, can't be undone) so the app can sort them and ask before a change.

**Do this right after you connect:** open the connector settings and look at the list.

- Leave the read tools on.
- Set the write tools to **ask every time**, or off if you only want lookups.
- Set the **RISKY** tool to **off** until you need it.

Your AI app decides what a brand new tool starts as. Most ask before running a tool that changes things, but check yours instead of assuming.

### Read tools

| Tool | What it gives you |
| --- | --- |
| `whoami` | A short profile: name, contact, status, licenses, office, team, sponsor, anniversary dates, commission plan and annual cap |
| `get_agent`, `search_agents` | Look up a Real agent by id, or find one by name, email or phone |
| `get_cap_info` | Commission plan, annual cap amount and cap year dates |
| `network_size`, `list_downline`, `front_line_agents`, `sponsor_tree` | Your network by tier, the agents in it, and the agents above you |
| `get_team`, `list_team_members` | A team and who is on it |
| `transaction_counts` | How many deals and listings you have at each stage |
| `list_transactions`, `list_listings`, `list_current_transactions` | Your deals and listings, with search and paging. Lists give a short summary per deal so a full page fits; ask for `detail: full` to get everything, 5 at a time |
| `production_summary` | Closed deals in a date range: count, volume, gross commission and your net payout, in total and by type |
| `get_transaction` | One deal in full, by id or transaction code |
| `list_transaction_agents` | The agents on one deal |
| `get_checklist`, `get_checklist_item`, `get_checklist_document` | A deal's checklist, its items and their documents |
| `list_drafts`, `get_draft` | Listings and transactions you've started but not submitted |
| `search_buyer_records`, `get_buyer_record` | Buyers you're working with under a buyer agreement |
| `search_api_reference` | Real's own API reference, read live: which endpoints exist and the exact fields each takes. Documentation only, no account data |
| `rezen_get` | Any other GET request to reZEN, for anything that doesn't have its own tool yet. It can only read |

### Money read tools

These show the money records Real lets an agent's API key read: what a deal pays you, and your revenue share.

| Tool | What it gives you |
| --- | --- |
| `get_payout_explanation`, `get_transaction_payment_info`, `get_paid_at_closing` | What a deal pays, to whom, and how reZEN worked it out |
| `list_money_transfers` | Money transfers recorded on a deal |
| `list_revshare_payments`, `get_revshare_payment`, `get_pending_revshare_payment`, `get_revshare_by_tier`, `list_revshare_contributors`, `get_revshare_performance` | Your revenue share |

### Write tools

These change things in reZEN. Switch them on or off in your AI app (see "Choosing what the AI may do" below). Each one is labeled as a change, so apps like Claude ask before running it unless you tell them otherwise.

| Tool | What it does |
| --- | --- |
| `create_listing` | The one multi-step tool: builds a whole listing as a **private draft** (start, property, price and dates, sellers, you as listing agent, commission split). It does not submit. |
| `start_listing_draft` | Starts an empty listing draft |
| `start_draft_from_transaction` | Starts a draft that copies a listing or transaction, for example to put a listing under contract |
| `start_draft_from_buyer_record` | Starts a transaction draft for a buyer record |
| `set_draft_property` | Address, county, year built, MLS number |
| `set_draft_price_and_dates` | Price, dates, both commission percents, and which side you represent |
| `add_draft_seller`, `update_draft_seller`, `remove_draft_seller` | Sellers on a draft |
| `add_draft_buyer`, `update_draft_buyer`, `remove_draft_buyer` | Buyers on a draft |
| `set_draft_owner_agent` | Puts you on the draft as its agent, with your office |
| `add_draft_co_agent`, `remove_draft_co_agent` | Another Real agent on the draft |
| `set_draft_commission_splits` | How the agents on the draft divide the agent commission, in percents |
| `set_draft_title_company` | The title or closing company contact |
| `set_draft_commission_payer` | Who pays the commission on the deal, usually the title company |
| `set_draft_personal_deal` | Marks a draft as your own purchase or sale |
| `add_draft_transaction_coordinator` | Adds a transaction coordinator |
| `submit_draft` | Turns a draft into a real listing or transaction. Can't be undone from here. |
| `delete_draft` | Deletes an unsubmitted draft |
| `create_buyer_record`, `update_buyer_record` | A buyer record and its agreement dates |
| `add_buyer_record_participant`, `remove_buyer_record_participant` | Buyers on a buyer record |
| `request_buyer_record_termination`, `cancel_buyer_record_termination` | Ask to end a buyer record, or withdraw that request |
| `request_transaction_termination` | Asks the brokerage to terminate a submitted listing or transaction |
| `set_checklist_item_complete` | Marks a checklist item done or not done |
| `delete_checklist_item`, `delete_checklist_document` | Deletes a checklist item or one of its documents |

How writes stay safe:

- **Draft first.** Nothing reaches your broker until `submit_draft`. Claude is told to call it, and every other tool that can't be taken back, only after you've seen exactly what will happen and said to do it. Those tools also refuse to run without an explicit `owner_confirmed`.
- **Nobody is added for you.** The connector never adds a co-agent, a team or a coordinator on its own. It adds one only when you name that person for that deal. If you're on more than one team it asks which, instead of picking.
- **If reZEN adds someone, you're told.** reZEN can put an agent on a draft by its own rules (a team's leader, for example). After any step that touches agents, the connector compares who is on the draft with who was asked for, and reports anyone extra as `agents_added_by_rezen`. It doesn't remove them or work around it.
- **A fixed list of writes.** The code can only send the requests in `WRITE_ROUTES` (`lib/rezen.ts`), one per write tool. There is no "send any request" tool for writes.
- **Only your own drafts.** Before changing, submitting or deleting a draft, the connector checks the id is one of your drafts. For buyer records, checklists and terminations, reZEN's own permissions decide what your key may touch.
- **Same privacy filter.** Everything a write tool returns goes through `lib/redact.ts` like every other answer.

### Risky tool (high risk: keep it off unless you need it)

> **Warning.** This one changes who gets paid. It is exactly what a scam email, a poisoned document or a bad web page would try to trick an AI into using. Leave it off unless you need it.

| Tool | What it does |
| --- | --- |
| `set_transaction_payouts` | Changes how much of the commission each person on a submitted deal receives |

Two things stand between this tool and a mistake:

1. **Your switch in the AI app.** Turn them off in your connector settings and the AI can't call them at all. We suggest leaving them off until the day you need one.
2. **Your approval, every time, even when switched on.** The first call never does anything. It returns a preview, a warning and a link to this connector's `/confirm` page. You read exactly what will be sent, type your connector password, and get a short code. The tool runs only when Claude calls it again with the same input and that code. The code works once, for that exact change, for a few minutes. Claude can't make the code itself, and no "always allow" setting in any app can skip the page.

MCP has a built-in way to ask the user a question mid-call (elicitation). This connector can't use it, because it keeps no open session on Vercel, and a client could auto-answer it anyway. The password page works in every client.

### How tools line up with Real's key permissions

When you create a key, reZEN lets you set each area to None, Read or Write. A tool only works if your key has the matching permission. This mapping is our best reading of the names, not something Real has published, so treat it as a guide.

| Key permission | Options | Tools that need it |
| --- | --- | --- |
| Transaction | None / Read / Write | Deals, listings, drafts, buyer records, checklists. Write: every draft, buyer record, termination and checklist write tool, and `set_transaction_payouts` |
| Team | None / Read / Write | `get_team`, `list_team_members`. No team write tools yet |
| Document | None / Read / Write | `get_checklist_document`. Write: `delete_checklist_document` |
| Account | None / Read | `whoami`, `get_agent`, `search_agents`. Even at Read, Real refuses payment details, payment methods, tax forms and beneficiary to an agent key |
| Income | None / Read | `get_payout_explanation`, `get_transaction_payment_info`, `get_paid_at_closing`, `list_money_transfers`, `production_summary` (best guess) |
| Rev Share | None / Read | The `revshare` tools |
| Rev Share Network | None / Read | `network_size`, `list_downline`, `front_line_agents`, `sponsor_tree` |
| Cap | None / Read | `get_cap_info` |
| Reference: MLS, boards, offices | None / Read / Write | No dedicated tools yet. Use `rezen_get` |

Account, Income, Rev Share and Cap only go up to Read. So changing bank accounts, payment methods, tax forms or sign-in settings looks to be something Real doesn't allow with an API key at all. If that changes, those would be added here as risky tools.

### What Real doesn't allow with an agent's API key

These were checked against a live account with a key that had every permission set as high as reZEN offers. Real refused them, so the connector has no tools for them. `rezen_get` can still try any of these paths if Real opens them up later.

| What | Real's answer |
| --- | --- |
| API keys (list, revoke) and two-step sign-in status | 401 from the sign-in service. Agent keys can't use it at all |
| Payment details, payable info, payment methods, payment settings history | 403 |
| Tax forms and tax form summary | 403 |
| Revenue share beneficiary | 403 |
| Revenue share history (other revenue share reads work) | 403 |
| Check deposits and bank accounts on a deal | 403 |
| Who can be assigned checklist items on a deal | 403 |
| Generating a buyer broker agreement | Refused as not allowed |

Also removed because the path we had was wrong, not because Real blocks it: the directory tools, one participant's details, and one participant's payment. They can come back once the right paths are confirmed.

### Not covered yet

- **Things Real doesn't seem to allow with a key:** changing bank accounts, payment methods or tax forms; changing your password or two-step sign-in (those need your reZEN password, not a key).
- **Creating a new API key.** The new key's secret would pass through the AI chat, which defeats the point of a secret. Make keys in reZEN.
- **Formats we couldn't confirm:** escrow and deposit writes, fees on a deal, W-9 upload, uploading documents to a checklist, creating or editing checklist items, mortgage and FMLS details on a draft, referral agents, editing people on a submitted deal, team invitations, directory entries, and the Reference (MLS, boards, offices) writes. Only sale deals with percent commissions are covered: no leases, flat fees or referral fees.

Real's own API reference reportedly lists about 735 endpoints. This connector has a dedicated tool for the ones whose formats we could work out, and `rezen_get` reads the rest. With Real's OpenAPI file in hand, the remaining write tools can be added the same way.

### Not yet confirmed against live reZEN

Real doesn't publish these request formats outside reZEN. The read tools that shipped first have been used against a real account. Everything else follows the community [`rezen` Python client](https://theperrygroup.github.io/rezen) and is tested here against a fake reZEN only. **No write has been sent to live reZEN.** Before you rely on a write tool, make one test draft, check it in reZEN, and delete it. Things to check first:

- **Commission percents.** The connector sends `3` for 3%, as the community client does. reZEN shows stored listings as `0.03`. If a test draft shows 300% or 0.03%, stop and open an issue.
- **Whether reZEN adds an agent to a new draft on its own**, and under what rule. The connector will report it if so.
- Whether reZEN accepts a draft with no team, a seller with no phone, and the listing dates as sent.
- What else reZEN wants before it accepts `submit_draft`. Its reply will say what's missing.
- The newer read tools (teams, directory, buyer records, drafts, checklist items), every money and account read tool, and every buyer record, termination and checklist write.
- **`set_transaction_payouts`.** Its request format comes from the community client. Real may refuse it to an agent key, the same way it refuses the bank and deposit reads. That can only be found out by trying a real change, which hasn't been done. If Real refuses it, it should be removed too.
- **The other write tools.** None has been run live, so none is confirmed as allowed for an agent key.
- **The key permission table above.**

## Set up your own copy (about 10 minutes, free)

No coding. You need a Real Brokerage reZEN login, a free Cloudflare account, a free GitHub account, and Claude (or another AI app that takes custom MCP connectors).

1. **Make a reZEN API key.** Read and accept Real's API License Agreement when reZEN shows it. In reZEN, open the three-dot menu next to your profile at the bottom right, choose **Security Settings**, then **+ Generate Key**. Name it "Claude". Tick every permission it offers (you choose what the AI may actually do later, inside Claude). Copy the key and keep the tab open.
2. **Make up a connector password.** At least 12 characters. It isn't your reZEN password. You type it once when you connect Claude, and again whenever you approve a risky action. Save it in your password manager.
3. **Click Deploy.**

   [![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/JLELLC/rezen-mcp-unofficial)

   Sign in to Cloudflare (or make a free account), and connect your GitHub account when it asks. Cloudflare makes your own private copy of the code there. Then it asks for two secrets:
   - `REZEN_API_KEY`: paste the key from step 1.
   - `CONNECTOR_PASSWORD`: the password from step 2.

   Click **Create and deploy** and wait about a minute.
4. **Copy your address.** When it finishes, Cloudflare shows an address like `https://rezen-mcp-unofficial.yourname.workers.dev`. Open it in a browser. You should see "reZEN MCP Unofficial is running."
5. **Add it to Claude.** In Claude, go to **Settings > Connectors > Add custom connector**. Name it `reZEN` and paste your address with `/mcp` on the end, for example `https://rezen-mcp-unofficial.yourname.workers.dev/mcp`. Click **Connect**, type your connector password on the page that opens, and click **Allow**.
6. **Pick what the AI may do.** In the connector's settings in Claude, set each tool to always allow, ask first, or off. A good start: read tools on, write tools on "ask first", the risky tool off.
7. Ask Claude something like "What deals do I have open in reZEN?"

To change a secret later: Cloudflare dashboard > **Workers & Pages** > `rezen-mcp-unofficial` > **Settings** > **Variables and Secrets**.

### If something goes wrong

- **The address shows an error page.** In Cloudflare, open the Worker's **Settings > Variables and Secrets** and check both secrets are there. Add any that's missing.
- **Claude says it can't connect.** Check the address ends in `/mcp` and starts with `https://`.
- **The password is refused.** It's the connector password you made up, not your reZEN password. It must be 12+ characters.
- **Tools answer with a 401 from reZEN.** The API key was pasted wrong or was revoked. Make a new one in reZEN and replace `REZEN_API_KEY`.
- **"Error 1102" now and then.** That's Cloudflare's free plan speed cap. Try again. See the note below.

### Prefer Vercel?

It works the same there.

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2FJLELLC%2Frezen-mcp-unofficial&project-name=rezen-mcp-unofficial&repository-name=rezen-mcp-unofficial&env=REZEN_API_KEY,CONNECTOR_PASSWORD&envDescription=REZEN_API_KEY%20is%20your%20reZEN%20API%20key.%20CONNECTOR_PASSWORD%20is%20a%20password%20you%20make%20up%20(12%2B%20characters)%20to%20sign%20Claude%20in.&envLink=https%3A%2F%2Fgithub.com%2FJLELLC%2Frezen-mcp-unofficial%23settings)

Vercel asks for the same two settings. Your connector address is your Vercel address with `/mcp` on the end, for example `https://rezen-mcp-unofficial-yourname.vercel.app/mcp`.

### Which host, and is it really free?

Read each host's own terms before you rely on this. Plans change.

- **Cloudflare Workers Free.** At the time of writing the free plan allows 100,000 requests a day, far more than one agent uses. We found nothing in Cloudflare's terms that limits the free plan to non-commercial use. The free plan also caps each request at 10 milliseconds of processor time. This connector runs close to that, so an occasional request may fail with "Error 1102". If that happens often, Cloudflare's paid Workers plan (about $5 a month) lifts the cap.
- **Vercel Hobby.** Free, but Vercel's terms say the Hobby plan is for "personal or non-commercial use" only. Running your real estate business through it likely counts as commercial, which means Vercel's paid Pro plan.

Both buttons only work while this GitHub repository is public.

## Settings

| Variable | Required | What it does |
| --- | --- | --- |
| `REZEN_API_KEY` | Yes | Your reZEN API key. Sent only to reZEN, in the `X-API-KEY` header. |
| `CONNECTOR_PASSWORD` | Yes | The password you type once when you connect Claude. 12+ characters. |
| `ALLOWED_REDIRECT_HOSTS` | No | Extra apps allowed to sign in, comma separated (Claude and localhost are built in). |
| `REZEN_WRITE_ENABLED` | No | Set to `false` to make the whole connector read-only: the write and risky tools aren't offered at all. Leave it out to offer everything. |
| `REZEN_RISKY_TOOLS` | No | Set to `none` to hide the risky tool (`set_transaction_payouts`). Leave it out to offer it. |
| `REZEN_PRIVACY_FILTER` | No | Set to `off` to show everything reZEN returns, including full bank, routing and tax numbers and personal details. Credentials are still never shown. |
| `REZEN_DISABLED_TOOLS` | No | Tool names to switch off, comma separated, for MCP clients that can't switch tools off themselves. |
| `AUTH_SECRET` | No | Change it to sign every connected app out without changing your password. |
| `PUBLIC_URL` | No | Pin the public address if you use a custom domain. |

On Cloudflare, add these under **Settings > Variables and Secrets** (or run `npx wrangler secret put NAME`). They take effect right away. On Vercel, add them under **Settings > Environment Variables**, then redeploy.

## How it keeps your data safe

- **Your key stays with your host.** It's stored as an encrypted secret in your own Cloudflare or Vercel account and is never logged, returned or put in a URL.
- **Real sign-in for the connector.** Claude connects with OAuth 2.1 (with PKCE). Only someone who knows your connector password can approve an app, so a leaked connector address alone gets nothing.
- **Nothing is stored.** Tokens are signed, not saved. Access tokens last 1 hour and refresh tokens 30 days. Changing `CONNECTOR_PASSWORD`, `REZEN_API_KEY` or `AUTH_SECRET` signs everything out at once.
- **A privacy filter on every answer.** By default, birth dates, home addresses, emergency contacts, signature and agreement fields, Stripe ids, onboarding applications, vendor numbers and ID images are removed, and bank, routing and tax numbers are cut to their last 4. Amounts, payouts and payment status are shown. `REZEN_PRIVACY_FILTER=off` shows everything. API keys, tokens, passwords and signing links are never shown, whatever the setting. See `lib/redact.ts`.
- **You hold the switches.** Every tool can be turned on or off in your AI app. Tools that change things are labeled that way so the app can ask first. Want a hard stop? `REZEN_WRITE_ENABLED=false` makes the connector read-only no matter what the app says.
- **Risky tools need a person.** Even when switched on, each use needs a fresh approval code from the password page. This works the same on Cloudflare and Vercel, with no database: the code is a signature tied to that exact action and expires in minutes.
- **What the AI reads stays in your chat.** Financial records the tools return become part of your conversation with the AI. Switch off the money read tools in your client if you don't want that.
- **Your clients' data.** Deals hold client names and details, and your network tools show other agents' info. Treat what Claude shows you the way you'd treat reZEN itself.

To cut access at any time: revoke the key in reZEN's Security Settings, or remove the connector in Claude, or change `CONNECTOR_PASSWORD` at your host.

## Known limits

- One answer holds about 60,000 characters. If a lookup is bigger, the connector returns the whole items that fit and says at the top how many were left out. It never cuts a list off without saying so.
- Your API key can't read its own expiry date (reZEN refuses that with a 401). Check it in reZEN under Security Settings.
- reZEN doesn't share cap progress (amount paid toward cap) with an API key. `get_cap_info` gives the plan's annual cap and the cap year dates.
- reZEN doesn't let an API key read checklist progress in bulk. `get_checklist` still shows each item and whether it's done.

## Develop

```
npm install
npm test                # end-to-end tests of sign-in, tools and the Cloudflare Worker against a fake reZEN
npm run typecheck
npm run dev:cloudflare  # run the Worker locally (copy .dev.vars.example to .dev.vars first)
npm run deploy          # deploy to your Cloudflare account with wrangler
```

`api/` holds the Vercel functions. `worker/index.ts` is the Cloudflare Worker entry and reuses the same code in `lib/`.

Endpoints follow the community [`rezen` Python client](https://theperrygroup.github.io/rezen). Real's own API docs are at `bolt.therealbrokerage.com/api/docs` (you need a reZEN sign-in).

## License and disclaimer

MIT. Copyright 2026 Jared Laster Enterprises LLC. See [LICENSE](LICENSE).

This software comes with no warranty of any kind. You run it at your own risk and you are responsible for what it does in your reZEN account, including any change an AI makes through it. Check anything that matters in reZEN itself.

**This is not an official Real Brokerage product. It is an independent, unofficial tool and is not affiliated with, endorsed by or supported by Real Brokerage (The Real Brokerage Inc.) or reZEN. Use at your own risk.** "Real", "Real Brokerage" and "reZEN" are trademarks of their owner. See [NOTICE](NOTICE).
