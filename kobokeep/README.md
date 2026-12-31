# Kobokeep (working name)

Offline-first shop manager for retailers: sales, stock, customer debts, barcode scanning, profit reports and staff accounts. One codebase for web, Android, iPhone and Windows.

## Run it on your computer (Node 22.18 or newer)

    npm ci
    npm test
    npm run build
    npm start        # http://localhost:8787

## Put the server online
Use the included `Dockerfile` on a host with HTTPS and a persistent disk mounted at `/data`.
Without the disk, data is lost on every redeploy. The installed apps need that https:// address
to sync. The camera on the website also needs HTTPS. Back up `/data` regularly.

## Online stores
In Account > Online store the owner picks a link name, adds bank details or a payment link
(for example a Paystack or Flutterwave page), and publishes. The store is then at
`https://your-server/#/store/link-name`, and all stores are searchable at `https://your-server/#/stores`.
Customers use one phone-number account for every store. Money goes straight to the store.
The app cannot see the payment: the owner must check the bank or provider before pressing Confirm.
Set `VITE_SERVER=https://your-server` when building the installed apps (in GitHub: a repository
variable named `VITE_SERVER`) so customers can shop from them without typing an address.

## Get the .apk, .exe, .msi and .ipa
1. Create a private GitHub repository and push this folder to its `main` branch.
2. Open Actions, then the "Build apps" run. Download the files under Artifacts.

The .apk is a debug build for testing and demos; a Play Store release needs your own signing key.
The Windows installers are unsigned, so Windows will warn when they are opened.

### iPhone .ipa
Add these under Settings > Secrets and variables > Actions:

| Secret | Where to find it |
|---|---|
| APPLE_TEAM_ID | Apple Developer > Membership |
| ASC_KEY_ID, ASC_ISSUER_ID | App Store Connect > Users and Access > Integrations (API key, Admin role) |
| ASC_KEY_P8 | Full text of the downloaded .p8 key file |

Register `com.kobokeep.app` (or your own ID in `capacitor.config.json`) and at least one test
iPhone in your Apple account. The export is for registered devices, not the App Store.
Never commit the .p8 file.

## What a buyer gets
- Keeps selling with no internet and syncs when it returns
- Stock and debts stay correct when several tills work offline (changes are merged, not overwritten)
- Staff cannot change prices, adjust stock or void sales; the server enforces it
- No paid APIs and no per-scan fees

## Not built yet (do before charging real customers)
- Checking that store owners are who they say (anyone can publish a store and receive money)
- Automatic payment confirmation from a provider, delivery, and phone number verification
- Password reset, removing staff, ending sessions
- Automatic backups and data export
- Receipt printer support, tax handling, currencies other than naira
- Custom app icons on Android and iPhone
- Privacy policy and terms (the server stores customer names and debts)
- Recognising products by camera without a barcode

Check that the name and the `com.kobokeep.app` ID are free before you brand it.
