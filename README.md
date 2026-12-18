# VTMK SQUAD: Windows kliens

Electron alkalmazás a VTMK SQUAD szerverhez. Hang, kamera és képernyőmegosztás a LiveKit JS klienssel, chat, privát üzenetek, kép- és fájlküldés. Magyar, angol és német felülettel.

## Mit tud

- Regisztráció (név, e-mail, jelszó) és belépés névvel vagy e-mail-címmel, a munkamenet megmarad.
- Szobafa jelszavas szobákkal, a tagok szerepkör-jelvénnyel (Tulajdonos, Admin, Moderátor), beszélő-jelzéssel, némítás-ikonokkal.
- Hang: hangaktiválás vagy **nyomd és beszélj** (alapból `F2`, átállítható), mikrofon- és hangszóró-választás, visszhang- és zajszűrés, hangerő.
- **Képernyőmegosztás** (képernyő vagy ablak, opcionálisan rendszerhanggal) és **kamera**, a többiek megosztását a chat fölött látod, dupla kattintásra teljes képernyő.
- Chat: élő üzenetek, korábbi üzenetek betöltése, olvasatlan jelzés, értesítés.
- **Ctrl+V**: a vágólapon lévő kép (a **PrintScreen** is oda másol) `screenshot-DÁTUM.png` néven csatolódik és a Küldés gombbal megy el. Fájlt a 📎 gombbal vagy húzással is lehet küldeni.
- Kezelés: szobák létrehozása/szerkesztése, tagok és szerepkörök, regisztráció módja, licenc aktiválása.
- Állapotsor: ping, csomagvesztés, kodek (Opus), online létszám, üzemidő, licenc.

## Fejlesztés

```bash
npm install
npm start          # lefordítja és elindítja az Electron-alkalmazást
npm test           # valódi szerverrel és Chromiummal végigviszi a főbb folyamatokat
npm run dist       # Windows telepítő (NSIS) és hordozható .exe a release/ mappába
```

A `npm test` a `../vtmk-speak/target/debug` mappából indítja a szervert (vagy a `VTMK_BIN_DIR` változó mutassa a helyét), előtte fordítsd le: `cargo build --workspace`.

## Windows telepítő GitHubról

A `.github/workflows/windows.yml` minden push után felépíti a telepítőt. Az **Actions → a legutóbbi futás → Artifacts → VTMK-SQUAD-Windows** alatt van a `.exe`. Egy `v1.0.0` címke GitHub-kiadásként is közzéteszi.

A telepítő **nincs kódaláírva**, ezért a Windows SmartScreen az első indításnál figyelmeztet: **További információ → Futtatás mindenképp**. Kódaláíró tanúsítvánnyal ez megszüntethető.

## Korlátok

- A nyomd-és-beszélj gomb csak akkor működik, ha az alkalmazás ablaka aktív (globális billentyűfigyeléshez natív modul kell).
- A hang-, kamera- és képernyőmegosztás a LiveKit szerveren át megy: helyi próba nélküle csak a chat és a fájlküldés működik.
- Nincs automatikus frissítés.

## Digitális aláírás (Windows 10/11, SmartScreen)

Aláíratlan telepítőre a Windows "A Windows megvédte a számítógépét" (SmartScreen) üzenetet mutatja. Aláírással ez megszűnik. A `windows.yml` automatikusan aláír, ha a repo **Settings → Secrets and variables → Actions → Secrets** alatt megvannak a titkok:

**A) Azure Artifact Signing (régi nevén Trusted Signing) – ajánlott, ~10 USD/hó, nincs fájl/hardverkulcs**
`AZURE_SIGN_ENDPOINT` (pl. `https://weu.codesigning.azure.net`), `AZURE_SIGN_ACCOUNT`, `AZURE_SIGN_PROFILE`, `AZURE_SIGN_PUBLISHER` (a tanúsítvány CN-je), `AZURE_TENANT_ID`, `AZURE_CLIENT_ID`, `AZURE_CLIENT_SECRET`.

**B) Tanúsítványfájl (.pfx)**: `WIN_CSC_LINK` (a pfx base64-ben), `WIN_CSC_KEY_PASSWORD`.

Ha egyik sincs megadva, aláíratlan telepítő készül (működik, de figyelmeztet).
