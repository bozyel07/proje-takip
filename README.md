# Project Tracking / Proje Takip

Track project income and expenses (construction projects with address, Pafta, Ada, Parsel) and your own payments: checks, taxes, bank loans and borrowed money.
Online with Firebase · Android APK · iPhone web app · English / Türkçe · PIN lock · Admin / User / Observer.

**Multi-company:** anyone can sign up from the login screen ("Create account"), enter a company name and get a completely separate space. Each company's projects, payments and users are invisible to every other company (enforced by `firestore.rules`).

Inside a company:

| Role | Sees | Can do |
|---|---|---|
| **Admin** | Everything | Projects, income/expenses, payments, users |
| **User** | Only projects the admin assigns | View + add/edit income & expenses in those projects |
| **Observer** | Only projects the admin assigns | View only |

Only the admin can see the Payments section (checks, taxes, loans, borrowed money).

---

## Setup (≈15 minutes)

### 1. Firebase (online database)
1. Go to https://console.firebase.google.com → **Add project** → name it e.g. `proje-takip`.
2. **Build → Authentication → Get started → Email/Password → Enable**.
3. **Build → Firestore Database → Create database** → choose a location (e.g. `eur3`) → *production mode*.
4. Firestore → **Rules** tab → delete everything, paste the content of `firestore.rules` → **Publish**.
5. **Project settings (⚙️) → Your apps → Web (</>)** → register app → copy the `firebaseConfig` values.
6. Open `www/firebase-config.js` and paste your values over the `PASTE_...` lines.

### 2. GitHub
1. Create a new **public** repository, e.g. `proje-takip`.
2. Upload all files of this folder (keep the `.github` folder — on the website use *Add file → Upload files* and drag the whole folder contents).
3. Repository **Settings → Pages → Source: GitHub Actions**.
4. Repository **Settings → Actions → General → Workflow permissions → Read and write** → Save.
5. Go to **Actions** tab: two jobs run automatically
   - *Publish web app* → your web address: `https://<your-github-name>.github.io/proje-takip/`
   - *Build Android APK* → the APK appears under **Releases** (`ProjeTakip.apk`).

### 3. First start
1. Open the web address → **Create account** → enter company name, your name, e-mail and password. You become the admin of that company.
2. Set your PIN.
3. Create projects, then add users in **Users** and tick which projects each one can see.

### iPhone
Open the web address in **Safari → Share → Add to Home Screen**.

### Android
Download `ProjeTakip.apk` from **Releases** and install (allow "install unknown apps"). New versions install over the old one.

---

## Kurulum (Türkçe özet)
1. **Firebase**: yeni proje → Authentication'da *E-posta/Şifre*'yi aç → Firestore oluştur → *Kurallar* sekmesine `firestore.rules` içeriğini yapıştır, *Yayınla* → Proje ayarları → Web uygulaması ekle → `firebaseConfig` değerlerini `www/firebase-config.js` dosyasına yapıştır.
2. **GitHub**: yeni *public* depo → tüm dosyaları yükle (`.github` klasörü dahil) → Settings → Pages → Source: **GitHub Actions** → Settings → Actions → Workflow permissions: **Read and write**.
3. **Actions** sekmesinde iki iş çalışır: web adresi `https://<kullanıcı-adın>.github.io/proje-takip/`, APK ise **Releases** altında.
4. Giriş ekranında **Hesap oluştur** → şirket adı, ad, e-posta, şifre. Her şirketin verisi tamamen ayrıdır; o şirketin yöneticisi siz olursunuz. PIN belirleyin.
5. iPhone: Safari → Paylaş → Ana Ekrana Ekle. Android: Releases'tan APK'yı indirip kur.

## Notes
- Payments with several installments (loans, structured taxes) are created as monthly records; weekend due dates move to Monday (option).
- Checks and other payments can be **delayed**; the original date is kept and shown.
- PIN is asked when the app opens and every time you come back to it. Forgot PIN → sign in again with e-mail/password.
- Removing a person: Users → Edit → untick **Account active** (they can no longer see anything).
