# Running the ERP

What keeps the books safe once the ERP is live (PRD "Non-functional requirements").

## Nightly books health check

Every night the app checks three things:

- total debits equal total credits;
- every posted voucher balances and matches its own total;
- the monthly summary that reports use agrees with the ledger.

If anything is wrong, every active Admin gets an email. The same check runs whenever someone opens **Settings → Books health** (Admins and Auditors).

The same nightly run also makes the drafts for recurring vouchers that fell due (rent, depreciation and so on) and for contracts billed on a schedule (O&M, consultancy). Each draft is made as the person who set the voucher up and waits under **Vouchers → Drafts** to be checked and posted; nothing posts by itself. Anyone who drafts vouchers can also make them straight away from **Vouchers → Recurring vouchers** and **Invoices → Recurring invoices**; contract invoices wait under **Invoices → Drafts**.

| Setting | Where | Value |
| --- | --- | --- |
| `CRON_SECRET` | Vercel or server environment | A long random string. Vercel sends it with its scheduled call. |
| `RESEND_API_KEY` | Vercel or server environment | From resend.com. Without it the check still runs; it just cannot email. |
| `EMAIL_FROM` | Vercel or server environment | A sender on a domain verified in Resend, e.g. `ERP <erp@exclusivesolutionsltd.com>` |

- **On Vercel:** `vercel.json` schedules the call at 02:00 Dhaka time.
- **On the VPS:** add a cron line:

  ```cron
  0 2 * * * curl -fsS -H "Authorization: Bearer $CRON_SECRET" https://erp.exclusivesolutionsltd.com/api/cron/nightly > /dev/null
  ```

To run the check by hand against any database:

```sh
DATABASE_URL=... npx tsx scripts/check-books.ts
```

## Backups

The PRD asks for a nightly dump kept 30 days, and a restore test every month.

- **Nightly backup:** `.github/workflows/backup.yml`, at 02:30 Dhaka time.
  - It dumps the production database and encrypts the dump with a passphrase. This repository is public, so nothing unencrypted leaves the runner.
  - It uploads the dump to Cloudflare R2 and deletes the copy from 31 days before.
- **Monthly restore test:** `.github/workflows/restore-test.yml`, on the 2nd of each month.
  - It restores the newest backup into a throwaway database and runs the books health check on it.
  - A red run means the backup could not be restored, or the restored books are wrong.

Both workflows can also be started by hand from the Actions tab. Until the secrets below are set, they finish with a notice and do nothing.

| Repository secret | What |
| --- | --- |
| `PROD_DATABASE_URL` | The production database. On Neon, use the direct connection string, not the pooled one. |
| `BACKUP_PASSPHRASE` | A long random passphrase. **Keep a copy outside GitHub**, e.g. in the MD's password manager. Without it, no backup can be opened. |
| `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET` | A private R2 bucket and an API token that can write to it. |

If the database runs on the VPS and is not reachable from the internet, run the same three commands from the server's cron instead: `pg_dump`, `gpg --symmetric`, `aws s3 cp`.

### Restoring

1. Download the backup from R2 (`daily/erp-YYYY-MM-DD.pgcustom.gpg`).
2. Decrypt it: `gpg --decrypt --output erp.pgcustom erp-YYYY-MM-DD.pgcustom.gpg` (it asks for the passphrase).
3. Restore into an empty database: `pg_restore --no-owner --no-privileges --dbname "$DATABASE_URL" erp.pgcustom`.
4. Check it: `DATABASE_URL=... npx tsx scripts/check-books.ts`.

Neon can also roll the database back to an earlier moment, but only as far back as its history window, which is short on the free plan. The nightly backups cover the 30 days.

## Audit trail

**Settings → Audit trail** (Admins and Auditors) lists every create, edit, submit, approve, post, reverse, cancel and period lock. For each one it shows who did it, when, and the values before and after. Filter it by record, action, person or date. **history** shows everything that happened to one record.

## Sign-in protection

- Sessions end after 30 minutes without activity.
- Admins and Accountants must use two-step sign-in.
- In production, sign-in and two-step codes are limited to 5 attempts a minute from one address. The counts are kept in the database (`rate_limits`), so the limit holds across server instances.

## Attendance by face

Everyone with a login registers their face once (**Attendance → Register your face**) and from then on checks in and out by showing it. The day's board and the monthly register are open to every role. Only an Admin can change anything, under **Attendance → Manage attendance**.

**First week**

1. Set the office hours, grace minutes and weekly days off. Until then the ERP assumes 9:00 to 18:00, 15 minutes' grace and Friday off.
2. Add this year's holidays, so nobody is marked absent on them.
3. Ask everyone to register on their own phone, and look through **Registered faces**: a warning shows when two logins have the same face.

**What is stored.** No picture is sent or kept. The phone turns the face into numbers, and only those are saved, encrypted with a key made from `BETTER_AUTH_SECRET`. **If that secret changes, everyone has to register again.** The numbers are deleted when the person removes them, when an Admin resets them, and when the login is deactivated. Attendance itself stays.

**When the camera does not work, or someone does not want to use their face,** an Admin enters the time under **Enter or correct a day** with a reason. Agreeing to face attendance has to stay a free choice.

**What it stops and what it does not.** The server picks random moves (turn left, turn right, open the mouth), decides the match and sets the time, so a colleague's face, a printed photo or a changed phone clock does not work. It does not stop someone with the technical skill to feed the browser a fake camera or to call the server by hand, a close look-alike, or someone who checks in and leaves. Do not use it as a way to sign in, and check by eye before cutting pay because of it.

**Tuning.** If the right people are often refused, raise `MATCH_DISTANCE` in `src/lib/face-match.ts` a little (0.45 now; 0.6 is the model's own, looser value). If the wrong person ever gets in, lower it.
