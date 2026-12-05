# Písmenka a čísla

Aplikace řekne písmenko nebo číslo a dítě vybere správný znak ze 4. Každá správná odpověď vybarví jednu smysluplnou část obrázku na pozadí (nejvýš 10 částí); po dokončení přijde další obrázek.

## Nahrání na GitHub
1. Na github.com vytvoř nový **veřejný** repozitář, např. `pismenka`.
2. „Add file → Upload files“, přetáhni všechny soubory z této složky (ne ZIP) a potvrď „Commit changes“.
3. Settings → Pages → Source: „Deploy from a branch“, větev `main`, složka `/ (root)`, Save.
4. Po chvíli bude aplikace na `https://TVOJE-JMENO.github.io/pismenka/`.

## Instalace na Android
Otevři adresu v Chrome → menu ⋮ → „Instalovat aplikaci“ nebo „Přidat na plochu“.

## Ovládání pro rodiče
- Podržet ⚙ (1,5 s): nahrávky zvuků, skóre, záloha, smazání.
- **Nahrávky:** u každého znaku ● nahrát (znovu ● ukončí), ▶ přehrát, 🗑 smazat. Bez nahrávky mluví český hlas počítače (na Windows je potřeba doinstalovat: Nastavení → Čas a jazyk → Řeč → Přidat hlasy → čeština).
- **Hlášky:** libovolný počet nahrávek pro začátek hry, správnou a špatnou odpověď, hotový obrázek a nový znak; hraje se náhodně jedna, nikdy dvakrát stejná za sebou. Bez hlášek je ticho.
- Obrázky k vybarvování: `img/` (CC0 z openclipart.org, viz `img/CREDITS.md`), seznam v `PICTURES` v `app.js`.
- **Vlastní obrázky:** v sekci Obrázky přidej SVG, PNG nebo JPG ze souboru nebo z adresy. Vlastní obrázky jsou na řadě před vestavěnými; „Jen moje obrázky“ vestavěné vypne. Ťuknutím na obrázek se začne vybarvovat hned. SVG se vybarvuje po částech kresby, PNG/JPG po oblastech shora dolů.
- Vlastní obrázky zůstávají jen v tomto zařízení a do repozitáře nepatří: obrázky postav z her a filmů (např. Pokémoni) jsou chráněné autorským právem, takže je používej jen soukromě.
- Nahrávky a vlastní obrázky se ukládají jen v tomto prohlížeči na tomto zařízení; záloha je neobsahuje.

## Skóre (0–100 %)
- Správně: `skóre + 30 % ze zbytku do 100` (0 → 30 → 51 → 66 → 76).
- Chyba: `skóre − 30 % ze skóre` (při 20 % ztráta 6, při 80 % ztráta 24).
- U jednoho znaku se strhává jen za první chybu.
- Nový znak: průměr aktivních ≥ 70 a každý ≥ 50.
Hodnoty se mění v `CONFIG` na začátku `core.js`.

## Soukromí
Nahrávky i vlastní obrázky zůstávají v zařízení, nikam se neposílají.

## Licence
Kód je pod licencí MIT (viz `LICENSE`). Obrázky v `img/` jsou CC0 (viz `img/CREDITS.md`).
