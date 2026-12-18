import asyncio, os, json, subprocess, time, signal
from urllib.parse import urlparse
from playwright.async_api import async_playwright

BASE = os.environ.get('BASE', 'http://localhost:8765/ilsolitoculo/')
# l'Excel dei voti di una giornata scaricato da Fantacalcio.it (non è nella repo)
VOTI = os.environ.get('VOTI_XLSX', '/home/claude/dati/voti15/voti15.xlsx')
XLS = os.environ.get('XLS', '/root/.claude/uploads/01e16dca-3147-5c65-b05b-ee8683976523/8977fb44-03_Campionato_-_Terza_Giornata.xls')
HERE = os.path.dirname(os.path.abspath(__file__))


# SOLO=13,14 per far girare solo alcuni scenari
SOLO = [x for x in os.environ.get('SOLO', '').split(',') if x]


async def apri(pw, env, passi, nome):
    if SOLO and nome.split()[0] not in SOLO:
        return
    subprocess.run(['fuser', '-k', '8899/tcp'], capture_output=True)
    time.sleep(0.3)
    srv = subprocess.Popen(['node', 'server.js'], cwd=HERE, env={**os.environ, 'XLS': XLS, **env},
                           stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    for _ in range(40):
        try:
            import urllib.request
            urllib.request.urlopen('http://localhost:8899/rest/v1/teams', timeout=1)
            break
        except Exception:
            time.sleep(0.25)
    b = await pw.chromium.launch(args=['--disable-features=LocalNetworkAccessChecks,PrivateNetworkAccessChecks'])
    ctx = await b.new_context(viewport={'width': 390, 'height': 900}, is_mobile=True, has_touch=True, service_workers='block')

    async def reroute(route):
        r = await route.fetch()
        body = (await r.text()).replace('https://digonsptxuawnehebotw.supabase.co', 'http://localhost:8899')
        await route.fulfill(response=r, body=body)
    # anche con ?sim=0 nell'indirizzo
    await ctx.route(lambda u: urlparse(u).path.endswith('/ilsolitoculo/'), reroute)
    pg = await ctx.new_page()
    errs = []
    pg.on('pageerror', lambda e: errs.append(str(e)))
    pg.on('console', lambda m: errs.append('console:' + m.text) if m.type == 'error' else None)
    await pg.goto(BASE)
    await pg.wait_for_timeout(500)
    print('---', nome)
    try:
        await passi(pg)
    finally:
        print('  errori pagina:', errs[:4])
        await b.close()
        srv.send_signal(signal.SIGTERM)
        srv.wait()


# un altro telefono o computer con lo stesso account: un contesto nuovo dello stesso browser
async def altro_dispositivo(pg):
    ctx = await pg.context.browser.new_context(viewport={'width': 390, 'height': 900}, is_mobile=True, has_touch=True, service_workers='block')

    async def reroute(route):
        r = await route.fetch()
        body = (await r.text()).replace('https://digonsptxuawnehebotw.supabase.co', 'http://localhost:8899')
        await route.fulfill(response=r, body=body)
    await ctx.route(lambda u: urlparse(u).path.endswith('/ilsolitoculo/'), reroute)
    p2 = await ctx.new_page()
    await p2.goto(BASE)
    await p2.wait_for_timeout(500)
    return p2


def sim_voti():
    import urllib.request
    return json.loads(urllib.request.urlopen('http://localhost:8899/__sim_voti', timeout=2).read())


# Le notifiche nel browser della prova: niente servizio di notifiche vero, quindi un finto
# PushManager (iscrizione, chiave, disiscrizione) e un finto permesso, che restano fra un
# caricamento e l'altro. standalone = app installata; ios = iPhone in Safari, senza app
def finto_push(standalone=True, ios=False, perm=None):
    return r"""(() => {
  const L = localStorage, F = window.__finto = { richieste: +(L.getItem('__f_rich') || 0), chiavi: JSON.parse(L.getItem('__f_chiavi') || '[]'), tolte: +(L.getItem('__f_tolte') || 0) };
  if (%(perm)s) L.setItem('__f_perm', %(perm)s);
  if (%(ios)s) {
    Object.defineProperty(navigator, 'userAgent', { get: () => 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1' });
    delete window.PushManager;
    return;
  }
  Object.defineProperty(Notification, 'permission', { get: () => L.getItem('__f_perm') || 'default', configurable: true });
  Notification.requestPermission = async () => { L.setItem('__f_rich', ++F.richieste); L.setItem('__f_perm', L.getItem('__f_risposta') || 'granted'); return Notification.permission; };
  const b64 = u => btoa(String.fromCharCode.apply(null, new Uint8Array(u))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const da64 = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) %% 4)), c => c.charCodeAt(0));
  const sub = () => { const x = JSON.parse(L.getItem('__f_sub') || 'null'); if (!x) return null; return {
    endpoint: x.endpoint, options: { applicationServerKey: da64(x.chiave).buffer },
    toJSON() { return { endpoint: x.endpoint, keys: { p256dh: 'B' + 'x'.repeat(86), auth: 'a'.repeat(22) } }; },
    unsubscribe: async () => { L.removeItem('__f_sub'); L.setItem('__f_tolte', ++F.tolte); return true; } }; };
  const pm = { getSubscription: async () => sub(),
    subscribe: async o => { const k = b64(o.applicationServerKey); F.chiavi.push(k); L.setItem('__f_chiavi', JSON.stringify(F.chiavi));
      L.setItem('__f_sub', JSON.stringify({ endpoint: 'https://fcm.googleapis.com/fcm/send/prova-' + F.chiavi.length, chiave: k })); return sub(); } };
  const reg = { pushManager: pm, scope: location.origin + '/ilsolitoculo/' };
  Object.defineProperty(navigator, 'serviceWorker', { value: { ready: Promise.resolve(reg), register: async () => reg, addEventListener() {} }, configurable: true });
  if (%(standalone)s) { const mm = window.matchMedia.bind(window);
    window.matchMedia = q => /display-mode: *standalone/.test(q) ? { matches: true, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} } : mm(q); }
})();""" % {'standalone': 'true' if standalone else 'false', 'ios': 'true' if ios else 'false', 'perm': repr(perm) if perm else 'null'}


def sebot_stato():
    import urllib.request
    return json.loads(urllib.request.urlopen('http://localhost:8899/__sebot', timeout=2).read())


async def login(pg):
    await pg.fill('#email', 'valerio@test.it')
    await pg.fill('#password', 'giusta')
    await pg.click('#loginBtn')
    await pg.wait_for_timeout(900)


async def affiancate(pg):
    """Le due formazioni della partita stanno una accanto all'altra, riga per riga, senza scorrere di lato."""
    a = await pg.eval_on_selector('.sheet .dc.sx.primo', 'e => e.getBoundingClientRect().toJSON()')
    b = await pg.eval_on_selector('.sheet .dc.dx.primo', 'e => e.getBoundingClientRect().toJSON()')
    assert abs(a['top'] - b['top']) < 1 and b['left'] >= a['right'] - 1, (a, b)
    largo = await pg.eval_on_selector('.sheet', 'e => e.scrollWidth > e.clientWidth')
    assert not largo, 'il foglio scorre di lato'
    righe = await pg.eval_on_selector_all('.sheet .dc.sx', 'l => l.map(e => Math.round(e.getBoundingClientRect().top))')
    righe_dx = await pg.eval_on_selector_all('.sheet .dc.dx', 'l => l.map(e => Math.round(e.getBoundingClientRect().top))')
    assert righe == righe_dx, 'le righe delle due colonne non sono allineate'
    print(f'  affiancate: {round(a["width"])} + {round(b["width"])} px, {len(righe)} righe allineate')


async def main():
    async with async_playwright() as pw:
        async def s1(pg):
            await login(pg)
            print('  utente:', await pg.inner_text('#userBtn'), '| sezioni:', await pg.locator('#nav a').count())
            print('  home:', (await pg.inner_text('#view')).strip().replace('\n', ' | ')[:180])
            print('  riquadri:', await pg.locator('.tile').count(), '| partite:', await pg.locator('.match').count(),
                  '| grafico:', await pg.locator('svg.chart').count())
        await apri(pw, {}, s1, '1 home')

        async def s2(pg):
            await login(pg)
            for sez, atteso in [('squadre', '.prow'), ('squadre/rosa', '.prow'), ('squadre/statistiche', 'svg.chart'),
                                ('squadre/confronto', '.tile'), ('giornata', '.match'), ('giornata/formazioni', '.form-pan'),
                                ('classifiche', '.tbl'), ('classifiche/coppa', '.tbl'), ('classifiche/playoff', '.match'),
                                ('lega', '.prow'), ('lega/albo', '.tbl'), ('lega/premi', '.prow'),
                                ('mercato', 'tr[data-svinc]'), ('mercato/operazioni', '.card')]:
                await pg.goto(BASE + '#/' + sez)
                await pg.wait_for_timeout(700)
                t = (await pg.inner_text('#view')).strip().replace('\n', ' | ')
                n = await pg.locator(atteso).count()
                print(f'  {sez}: {n} elementi · {t[:90]}')
                assert n > 0, 'sezione vuota: ' + sez
            # i vecchi indirizzi portano dove sta ora la stessa cosa
            for vecchio, nuovo in [('calendario', 'giornata'), ('rose', 'squadre/rosa'), ('statistiche', 'lega'),
                                   ('coppe', 'classifiche/coppa'), ('albo', 'lega/albo'), ('confronto', 'squadre/confronto'),
                                   ('svincolati', 'mercato')]:
                await pg.goto(BASE + '#/' + vecchio); await pg.wait_for_timeout(500)
                assert pg.url.endswith('#/' + nuovo), (vecchio, pg.url)
            print('  vecchi indirizzi: ok')
        await apri(pw, {}, s2, '2 tutte le sezioni')

        async def s3(pg):
            await login(pg)
            await pg.goto(BASE + '#/giornata')
            await pg.wait_for_timeout(700)
            await pg.click('.match[data-match]')
            await pg.wait_for_timeout(700)
            print('  tabellino:', (await pg.inner_text('.sheet-h')).replace('\n', ' · ')[:90])
            sx, dx = await pg.locator('.sheet .dc.sx .badge').count(), await pg.locator('.sheet .dc.dx .badge').count()
            print('  giocatori in campo:', sx, '+', dx, '| numeri:', await pg.locator('.sheet .confronto .cr').count())
            assert sx >= 10 and dx >= 10 and await pg.locator('.sheet .confronto .cr').count() == 4
            await affiancate(pg)
            body = await pg.inner_text('.sheet-b')
            print('  contiene marcatori:', '⚽' in body, '| contiene sostituzioni:', 'SOSTITUZIONI' in body.upper())
        await apri(pw, {}, s3, '3 tabellino di una partita')

        async def s4(pg):
            await login(pg)
            await pg.goto(BASE + '#/classifiche')
            await pg.wait_for_timeout(700)
            for c in ['corretta', 'coppa-di-lega', 'sfigometro', 'gol-reali', 'coppa']:
                await pg.click(f'a.chip[href="#/classifiche/{c}"]')
                await pg.wait_for_timeout(500)
                righe = await pg.locator('.tbl tbody tr').count()
                print(f'  {c}: {righe} righe · {(await pg.inner_text(".card .sec-h")).replace(chr(10), " ")[:50]}')
        await apri(pw, {}, s4, '4 tutte le classifiche')

        async def s5(pg):
            await login(pg)
            await pg.click('#userBtn')
            await pg.wait_for_timeout(200)
            print('  voce admin visibile:', await pg.is_visible('#adminBtn'))
            await pg.set_input_files('#roundFile', XLS)
            await pg.wait_for_timeout(3000)
            print('  anteprima:', (await pg.inner_text('.sheet-h')).replace('\n', ' · ')[:80])
            print('  riquadri anteprima:', await pg.locator('.sheet .tile').count())
            await pg.click('[data-act="go"]')
            await pg.wait_for_timeout(2500)
            inviato = json.load(open('/tmp/import_round.json')) if os.path.exists('/tmp/import_round.json') else {}
            print('  inviato al database:', inviato)
            print('  avviso:', (await pg.inner_text('#notices')).strip().replace('\n', ' | ')[:120])
            print('  differenze mostrate:', await pg.locator('.sheet').count())
        try:
            os.remove('/tmp/import_round.json')
        except Exception:
            pass
        await apri(pw, {'ADMIN': '1', 'DIFF': '1'}, s5, '5 amministratore carica la giornata')

        async def s6(pg):
            await login(pg)
            await pg.goto(BASE + '#/squadre/confronto')
            await pg.wait_for_timeout(900)
            print('  riquadri:', await pg.locator('.tile').count(), '| legenda:', await pg.locator('.legend span').count(),
                  '| precedenti:', await pg.locator('.match').count())
            print('  testo:', (await pg.inner_text('#view')).strip().replace(chr(10), ' | ')[:150])
            await pg.select_option('[data-conf="b"]', label='Giuseppe')
            await pg.wait_for_timeout(800)
            print('  dopo il cambio:', (await pg.inner_text('.tiles')).replace(chr(10), ' ')[:110])
            await pg.goto(BASE + '#/squadre')
            await pg.wait_for_timeout(900)
            print('  squadra:', (await pg.inner_text('.tiles')).replace(chr(10), ' ')[:110],
                  '| partite:', await pg.locator('.esito').count())
            await pg.click('#sqChips [data-squadra="team-Giuseppe"]'); await pg.wait_for_timeout(700)
            assert 'GIUSEPPE' in (await pg.inner_text('.card .sec-h h2')).upper()
        await apri(pw, {}, s6, '6 squadra e testa a testa')

        # 7) il database della stagione non c'è ancora
        async def s7(pg):
            await login(pg)
            print('  entrato lo stesso:', await pg.is_visible('#nav'), '| sezioni:', await pg.locator('#nav a').count())
            print('  avviso:', (await pg.inner_text('#notices')).strip().replace(chr(10), ' | ')[:190])
            print('  home:', (await pg.inner_text('#view')).strip().replace(chr(10), ' | ')[:110])
            for sez in ['squadre/rosa', 'giornata', 'giornata/formazioni', 'classifiche', 'lega', 'squadre/statistiche', 'lega/albo']:
                await pg.goto(BASE + '#/' + sez)
                await pg.wait_for_timeout(600)
                print(f'  {sez}:', (await pg.inner_text('#view')).strip().replace(chr(10), ' | ')[:80])
        await apri(pw, {'ADMIN': '1', 'NOSTAGIONE': '1'}, s7, "7 database della stagione mancante")

        # 8) la navigazione: barra in basso con Schiera al centro, "Altro", riquadro verde in Home
        async def s8(pg):
            await login(pg)
            barra = await pg.eval_on_selector('#nav', 'e => { const r = e.getBoundingClientRect(); return [getComputedStyle(e).position, Math.round(innerHeight - r.bottom)] }')
            voci = [v.strip() for v in await pg.locator('#nav > a, #nav > button').all_inner_texts()]
            print('  barra:', barra, '|', ' · '.join(voci))
            assert barra[0] == 'fixed' and barra[1] == 0, 'la barra non sta in basso'
            visibili = [v.strip() for v in await pg.locator('#nav > a:visible, #nav > button:visible').all_inner_texts()]
            assert visibili == ['Home', 'Giornata', 'Schiera', 'Classifiche', 'Altro'], visibili
            verde = (await pg.inner_text('#schieraBig')).replace(chr(10), ' ')
            print('  riquadro verde in Home:', verde)
            assert 'SCHIERA LA FORMAZIONE' in verde.upper() and await pg.is_visible('#schieraBig')
            assert await pg.locator('#schieraBig [data-conto]').count() == 1, 'manca il conto alla rovescia'
            c1 = await pg.inner_text('#schieraBig [data-conto]'); await pg.wait_for_timeout(1300)
            c2 = await pg.inner_text('#schieraBig [data-conto]')
            print('  conto alla rovescia:', c1, '->', c2)
            assert c1 != c2, 'il conto alla rovescia non scorre'
            assert await pg.locator('#view a[href="schiera/"], #view a[href="#/schiera"]').count() == 0, 'il pulsante nero è ancora nella Home'
            print('  pallino "da schierare":', await pg.locator('#nav .tb-schiera[data-da-fare]').count())
            # "Altro": le sezioni che non stanno nella barra
            await pg.click('#altroBtn'); await pg.wait_for_timeout(300)
            tessere = await pg.locator('.altro-grid a').all_inner_texts()
            print('  pannello:', ' · '.join(tessere))
            assert await pg.locator('.altro .schiera-big').count() == 0
            assert len(tessere) == 3 and [t.strip().upper().split()[0] for t in tessere] == ['SQUADRE', 'LEGA', 'MERCATO'], tessere
            await pg.click('.altro-grid a[href="#/squadre"]'); await pg.wait_for_timeout(700)
            assert pg.url.endswith('#/squadre') and await pg.locator('.scrim').count() == 0
            assert (await pg.get_attribute('#altroBtn', 'aria-current')) == 'page'
            assert not await pg.is_visible('#schieraBig'), 'il riquadro verde deve stare solo in Home'
            # Schiera dentro il sito: stessa intestazione, stessa barra
            await pg.click('#nav .tb-schiera'); await pg.wait_for_timeout(900)
            print('  Schiera:', pg.url.split('#')[1], '|', (await pg.inner_text('#fileName')), '|',
                  (await pg.inner_text('#conto')).replace(chr(10), ' ')[:80])
            assert pg.url.endswith('#/schiera') and await pg.is_visible('#pitch') and await pg.is_visible('#saveBtn')
            assert not await pg.is_visible('#view') and await pg.is_visible('.crest')
            sb = await pg.eval_on_selector('#bar', 'e => Math.round(innerHeight - e.getBoundingClientRect().bottom)')
            tb = await pg.eval_on_selector('#nav', 'e => Math.round(e.getBoundingClientRect().height)')
            print(f'  barra di Schiera {sb}px dal fondo, barra delle sezioni alta {tb}px')
            assert sb >= tb, 'la barra di Schiera finisce sotto quella delle sezioni'
            for w in (390, 1100):
                await pg.set_viewport_size({'width': w, 'height': 800}); await pg.wait_for_timeout(200)
                sc = await pg.evaluate('document.documentElement.scrollWidth > document.documentElement.clientWidth')
                pos = await pg.eval_on_selector('#nav', 'e => getComputedStyle(e).position')
                print(f'  {w}px: barra {pos}, scorre di lato: {sc}')
                assert not sc
            await pg.evaluate("location.hash = '#/classifiche'"); await pg.wait_for_timeout(600)
            assert not await pg.is_visible('#pitch') and await pg.is_visible('#view')
            # sul computer (siamo a 1100 px): Schiera è il riquadro verde in ogni sezione, non una voce della barra
            voci_pc = [v.strip() for v in await pg.locator('#nav > a:visible, #nav > button:visible').all_inner_texts()]
            print('  computer, barra:', ' · '.join(voci_pc), '| riquadro in Classifiche:', await pg.is_visible('#schieraBig'))
            assert voci_pc == ['Home', 'Giornata', 'Classifiche', 'Squadre', 'Lega', 'Mercato'], voci_pc
            assert await pg.is_visible('#schieraBig')
            await pg.click('#schieraBig'); await pg.wait_for_timeout(800)
            print('  computer, dal riquadro a:', pg.url.split('#')[1], '| riquadro dentro Schiera:', await pg.is_visible('#schieraBig'))
            assert pg.url.endswith('#/schiera') and not await pg.is_visible('#schieraBig') and await pg.is_visible('#pitch')
            await pg.set_viewport_size({'width': 390, 'height': 800}); await pg.evaluate("location.hash = '#/classifiche'"); await pg.wait_for_timeout(600)
            assert not await pg.is_visible('#schieraBig'), 'al telefono il riquadro sta solo in Home'
        await apri(pw, {}, s8, '8 barra, Schiera al centro, riquadro verde in Home')

        FORMAZIONI = os.environ.get('FORMAZIONI', '/home/claude/Formazioni.xls')
        FC = os.environ.get('FC_XLSX', '/tmp/fc_stats.xlsx')
        ENGINE = os.path.join(HERE, '..', '..', '..', 'schiera-formazione', 'src', 'engine.js')

        # 9) Giornata → Formazioni, e le partite non ancora giocate che si toccano
        async def s9(pg):
            await login(pg)
            await pg.goto(BASE + '#/giornata/formazioni'); await pg.wait_for_timeout(1000)
            testa = (await pg.inner_text('.card .sec-h')).replace(chr(10), ' ')
            chip = [c.replace(chr(10), ' ') for c in await pg.locator('.sq-sel .chip').all_inner_texts()]
            visibili = await pg.locator('.form-pan:visible').count()
            print(f'  {testa} | selettore: {" · ".join(chip)}')
            assert 'GIORNATA 5' in testa.upper() and 'in corso' in testa and len(chip) == 8 and visibili == 1
            assert sum('salvata' in c for c in chip) == 3 and sum('non ancora' in c for c in chip) == 5
            # la propria squadra è scelta, l'avversario è subito accanto
            assert chip[0].startswith('Valerio') and (await pg.get_attribute('.sq-sel .chip >> nth=0', 'aria-pressed')) == 'true'
            pan = await pg.inner_text('.form-pan:visible')
            assert pan.upper().startswith('VALERIO') and await pg.locator('.form-pan:visible .prow').count() >= 11
            # tutto il selettore sta in vista, senza scorrere
            assert not await pg.eval_on_selector('.sq-sel', 'e => e.scrollWidth > e.clientWidth')
            alto = await pg.eval_on_selector('.sq-sel', 'e => Math.round(e.getBoundingClientRect().height)')
            print('  selettore alto', alto, 'px | prima:', pan.replace(chr(10), ' ')[:70])
            # un'altra squadra: si cambia senza ricaricare
            await pg.click('.sq-sel .chip:has-text("Colombrita")'); await pg.wait_for_timeout(200)
            pan = await pg.inner_text('.form-pan:visible')
            assert pan.upper().startswith('COLOMBRITA') and 'non ancora schierata' in pan, pan[:80]
            assert await pg.locator('.form-pan:visible').count() == 1
            # "contro …" apre la partita con le due formazioni affiancate
            await pg.click('.sq-sel .chip:has-text("Sebi")'); await pg.wait_for_timeout(200)
            await pg.click('.form-pan:visible .contro'); await pg.wait_for_timeout(900)
            print('  contro:', (await pg.inner_text('.sheet-h')).replace(chr(10), ' · ')[:100])
            await affiancate(pg)
            await pg.click('.sheet [data-act="close"]'); await pg.wait_for_timeout(200)
            # una giornata già giocata: le formazioni del file, con i fantavoti; la squadra scelta resta Sebi
            await pg.click('[data-gio="3"]'); await pg.wait_for_timeout(900)
            chip = [c.replace(chr(10), ' ') for c in await pg.locator('.sq-sel .chip').all_inner_texts()]
            assert all(' pt' in c for c in chip), chip
            mia = await pg.inner_text('.form-pan:visible')
            print('  giornata 3:', ' · '.join(chip)[:90], '|', mia.replace(chr(10), ' ')[:80])
            assert mia.upper().startswith('SEBI') and 'punti' in mia and 'TITOLARI' in mia.upper()
            # Partite: la giornata in corso, una partita da giocare si tocca e mostra le formazioni affiancate
            await pg.click('a.chip[href="#/giornata"]'); await pg.wait_for_timeout(700)
            assert 'GIORNATA 3' in (await pg.inner_text('.card .sec-h')).upper(), 'Partite riparte dalla giornata scelta'
            await pg.click('[data-gio="5"]'); await pg.wait_for_timeout(700)
            await pg.click('.match[data-formazioni]:has-text("Valerio")'); await pg.wait_for_timeout(900)
            foglio = await pg.inner_text('.sheet')
            print('  partita da giocare:', foglio.replace(chr(10), ' ')[:140])
            assert 'formazioni salvate' in foglio and await pg.locator('.sheet .dc .badge').count() >= 11
            await affiancate(pg)
            for w in (360, 1100):
                await pg.set_viewport_size({'width': w, 'height': 800}); await pg.wait_for_timeout(300)
                await affiancate(pg)
        await apri(pw, {'PRELOAD': '1', 'FORMAZIONI': FORMAZIONI}, s9, '9 formazioni della giornata')

        # 10) l'amministratore scarica tutte le formazioni in un file
        async def s10(pg):
            await login(pg)
            await pg.click('#userBtn'); await pg.wait_for_timeout(200)
            assert await pg.is_visible('#tutteBtn') and await pg.is_visible('#fcBtn')
            await pg.click('#tutteBtn'); await pg.wait_for_timeout(1200)
            assert pg.url.endswith('#/giornata/formazioni')
            elenco = await pg.inner_text('.sheet')
            print('  prima di scaricare:', elenco.replace(chr(10), ' ')[:160])
            assert 'Mancano 5' in elenco
            async with pg.expect_download() as dl:
                await pg.click('.sheet [data-act="go"]')
            d = await dl.value
            await d.save_as('/tmp/tutte.xls')
            await pg.wait_for_timeout(500)
            print('  file:', d.suggested_filename, '|', (await pg.inner_text('#notices')).replace(chr(10), ' ')[:150])
            assert d.suggested_filename.endswith('_tutte.xls')
            js = ("const E=require(process.argv[1]),fs=require('fs');const wb=E.load(new Uint8Array(fs.readFileSync('/tmp/tutte.xls')));"
                  "const o={};wb.sheetNames.forEach(n=>{o[n]=wb.roster(n).filter(p=>p.number!=null).map(p=>[p.number,p.name]).sort((a,b)=>a[0]-b[0])});console.log(JSON.stringify(o))")
            fogli = json.loads(subprocess.run(['node', '-e', js, ENGINE], capture_output=True, text=True, check=True).stdout)
            print('  nel file:', {k: len(v) for k, v in fogli.items()})
            assert len(fogli['Valerio']) == 11 and fogli['Valerio'][0][1] == 'Meret'
            assert len(fogli['Sebi']) == 18 and len(fogli['Massimo']) == 18   # nel finto Supabase schierano 18 giocatori
            assert all(len(fogli[k]) == 0 for k in fogli if k not in ('Valerio', 'Sebi', 'Massimo')), 'chi non ha schierato deve avere il foglio vuoto'
        await apri(pw, {'ADMIN': '1', 'PRELOAD': '1', 'FORMAZIONI': FORMAZIONI}, s10, '10 tutte le formazioni in un file')

        # 11) l'amministratore carica le medie di Fantacalcio.it, che compaiono in Rosa
        async def s11(pg):
            await login(pg)
            await pg.goto(BASE + '#/squadre/rosa'); await pg.wait_for_timeout(900)
            assert await pg.locator('.prow.quattro').count() == 0
            print('  prima:', (await pg.inner_text('.card p.small')).replace(chr(10), ' ')[:110])
            await pg.click('#userBtn'); await pg.click('#fcBtn')
            await pg.set_input_files('#fcFile', FC); await pg.wait_for_timeout(1500)
            anteprima = await pg.inner_text('.sheet')
            print('  anteprima:', anteprima.replace(chr(10), ' ')[:150])
            assert '2026/27' in anteprima and 'giocatori nel file' in anteprima
            await pg.click('.sheet [data-act="go"]'); await pg.wait_for_timeout(1500)
            print('  inviato:', json.load(open('/tmp/import_fc.json')), '|', (await pg.inner_text('#notices')).replace(chr(10), ' ')[:90])
            righe = await pg.locator('.prow.quattro:not(.testata)').count()
            fonte = await pg.inner_text('.card p.small')
            print(f'  Rosa: {righe} giocatori con la colonna Serie A |', fonte.replace(chr(10), ' ')[:120])
            assert righe >= 25 and 'Fantacalcio.it' in fonte
            assert await pg.locator('.card p.small a[href="https://www.fantacalcio.it/statistiche-serie-a"]').count() == 1
        try:
            os.remove('/tmp/import_fc.json')
        except Exception:
            pass
        await apri(pw, {'ADMIN': '1'}, s11, '11 medie di Fantacalcio.it')

        # 12) statistiche di squadra e di lega: grafici, numeri e tocchi
        async def s12(pg):
            await login(pg)
            await pg.goto(BASE + '#/squadre/statistiche'); await pg.wait_for_timeout(1200)
            grafici = await pg.locator('svg.chart').count()
            titoli = [t.strip() for t in await pg.locator('.card .sec-h h2, .card .sec-h h3').all_inner_texts()]
            print(f'  squadra: {grafici} grafici ·', ' · '.join(titoli))
            assert grafici == 3 and await pg.locator('.coppia').count() == 4
            assert await pg.locator('details.numeri').count() >= 2
            col = pg.locator('.chart-wrap.tt g[data-tt]').first
            await col.hover(); await pg.wait_for_timeout(300)
            tip = await pg.inner_text('.chart-wrap.tt .tip')
            print('  tocco sulla colonna:', tip.replace(chr(10), ' · '))
            assert 'Giornata' in tip and 'lasciati' in tip
            await pg.goto(BASE + '#/lega'); await pg.wait_for_timeout(1200)
            rec = await pg.locator('.card:first-of-type .prow').count()
            # in Giornata il punteggio sta centrato sotto il risultato
            await pg.goto(BASE + '#/giornata'); await pg.wait_for_timeout(900)
            scarti = await pg.evaluate("""() => [...document.querySelectorAll('.match .ris')].filter(r => r.querySelector('.pts')).map(r => {
              const a = r.querySelector('.score').getBoundingClientRect(), b = r.querySelector('.pts').getBoundingClientRect();
              return Math.abs((a.left + a.right) / 2 - (b.left + b.right) / 2); })""")
            assert scarti and max(scarti) < 1, scarti
            await pg.goto(BASE + '#/lega'); await pg.wait_for_timeout(1200)
            print('  lega: record', rec, '| grafici', await pg.locator('svg.chart').count(),
                  '|', (await pg.inner_text('#view')).replace(chr(10), ' ')[60:200])
            assert rec >= 6 and await pg.locator('svg.chart').count() == 1
            for w in (390, 1100):
                await pg.set_viewport_size({'width': w, 'height': 800}); await pg.wait_for_timeout(300)
                for h in ('#/lega', '#/squadre/statistiche', '#/giornata/formazioni', '#/squadre/rosa', '#/mercato', '#/mercato/operazioni'):
                    await pg.evaluate(f"location.hash = '{h}'"); await pg.wait_for_timeout(700)
                    assert not await pg.evaluate('document.documentElement.scrollWidth > document.documentElement.clientWidth'), (w, h)
            print('  niente scorrimento di lato a 390 e 1100 px')
        await apri(pw, {'PRELOAD': '1', 'FC': FC}, s12, '12 statistiche')

        # 13) mercato: svincolati con filtri e ordinamento, l'amministratore prende un giocatore,
        #     il modello .xls si aggiorna, l'operazione si annulla, il file di giornata la controlla
        def modello():
            js = ("const E=require(process.argv[1]),fs=require('fs');const wb=E.load(new Uint8Array(fs.readFileSync('/tmp/modello_mercato.xls')));"
                  "const L=wb.grid('LISTONE'),l=[];for(let r=1;r<400;r++){const n=L.str(r,1);if(n)l.push(n)}"
                  "console.log(JSON.stringify({posto3:wb.roster('Valerio')[2].name,crediti:wb.grid('ROSE').num(0,19),listone:l}))")
            return json.loads(subprocess.run(['node', '-e', js, ENGINE], capture_output=True, text=True, check=True).stdout)

        async def s13(pg):
            for f in ('/tmp/modello_mercato.xls', '/tmp/mercato_op.json', '/tmp/mercato_dal_file.json'):
                if os.path.exists(f):
                    os.remove(f)
            await login(pg)
            await pg.goto(BASE + '#/mercato'); await pg.wait_for_timeout(1200)
            righe = await pg.locator('tr[data-svinc]').count()
            print('  svincolati:', righe, '|', await pg.inner_text('#svN'))
            assert righe == 302 and '302' in await pg.inner_text('#svN')
            await pg.click('[data-mf-ruolo="P"]'); await pg.wait_for_timeout(200)
            assert await pg.locator('tr[data-svinc]').count() == 37
            await pg.fill('[data-mf="q"]', 'ble'); await pg.wait_for_timeout(200)
            nomi = [x.strip() for x in await pg.locator('tr[data-svinc] td:first-child b').all_inner_texts()]
            assert nomi == ['Bleve'], nomi
            await pg.fill('[data-mf="q"]', ''); await pg.click('[data-mf-ruolo=""]')
            await pg.select_option('[data-mf="club"]', 'Lecce'); await pg.wait_for_timeout(200)
            club = set(x.strip() for x in await pg.locator('tr[data-svinc] .tel').all_inner_texts())
            assert club == {'Lecce'}, club
            await pg.select_option('[data-mf="club"]', '')
            # ordinamento: Gol, dal più alto e poi dal più basso; la colonna scelta si vede anche al telefono
            await pg.select_option('[data-mf="ord"]', 'gf'); await pg.wait_for_timeout(200)
            assert await pg.is_visible('th[data-ord="gf"]')
            gol = [int(x) for x in await pg.locator('tr[data-svinc] td.ord').all_inner_texts() if x.strip() != '—']
            assert gol == sorted(gol, reverse=True) and gol[0] > 0, gol[:8]
            await pg.click('th[data-ord="gf"]'); await pg.wait_for_timeout(200)
            gol2 = [int(x) for x in await pg.locator('tr[data-svinc] td.ord').all_inner_texts() if x.strip() != '—']
            assert gol2 == sorted(gol2), gol2[:8]
            print('  filtri (ruolo, nome, squadra) e ordinamento (Gol ↓ e ↑): ok')
            assert not await pg.evaluate('document.documentElement.scrollWidth > document.documentElement.clientWidth')
            # l'operazione: Bleve (P, Lecce) a Valerio per 5 crediti, poi Contini svincolato
            await pg.select_option('[data-mf="ord"]', 'fm')
            await pg.fill('[data-mf="q"]', 'Bleve'); await pg.wait_for_timeout(200)
            await pg.click('tr[data-svinc]:has-text("Bleve")'); await pg.wait_for_timeout(700)
            nt = await pg.locator('.sheet .tiles.compatti .tile').count()
            assert nt == 8, (nt, (await pg.inner_text('.sheet'))[:300])
            assert await pg.is_disabled('.sheet [data-act="go"]')
            await pg.select_option('.sheet [data-op="team"]', 'team-Valerio'); await pg.fill('.sheet [data-op="acquisto"]', '5')
            pen = (await pg.inner_text('.sheet [data-op="pen"]')).replace('\xa0', ' ')
            assert '1° anno di contratto, penale 2' in pen, pen
            await pg.click('.sheet [data-act="go"]'); await pg.wait_for_timeout(600)
            assert await pg.locator('tr.preso:has-text("Bleve")').count() == 1 and '1 movimento' in await pg.inner_text('.op-corso')
            assert 'Operazione (1)' in await pg.inner_text('.schede')
            await pg.click('.op-corso'); await pg.wait_for_timeout(1000)
            sim = (await pg.inner_text('#opSim')).replace(chr(10), ' ')
            print('  solo l\'acquisto:', sim)
            assert 'giocatori 30 (massimo 29)' in sim and await pg.is_disabled('[data-opx="conferma"]')
            await pg.select_option('[data-opa="svTeam"]', 'team-Valerio'); await pg.wait_for_timeout(200)
            await pg.select_option('[data-opa="svGioc"]', 'pl-team-Valerio-3'); await pg.click('[data-opx="add-sv"]'); await pg.wait_for_timeout(300)
            sim = (await pg.inner_text('#opSim')).replace(chr(10), ' ')
            print('  con lo svincolo di Contini:', sim)
            assert '73 → 68' in sim and 'rosa 29 → 29' in sim and await pg.is_enabled('[data-opx="conferma"]')
            await pg.fill('[data-opi="acquisti.0.costo"]', '500'); await pg.wait_for_timeout(100)
            assert await pg.is_disabled('[data-opx="conferma"]') and 'crediti sotto zero' in await pg.inner_text('#opSim')
            await pg.fill('[data-opi="acquisti.0.costo"]', '5'); await pg.wait_for_timeout(100)
            await pg.click('[data-opx="conferma"]'); await pg.wait_for_timeout(3000)
            avvisi = (await pg.inner_text('#notices')).replace(chr(10), ' ')
            print('  avvisi:', avvisi[:240])
            assert 'Valerio svincola Contini; Bleve a Valerio' in avvisi and 'Valerio 73 → 68' in avvisi and 'formazione salvata' in avvisi
            op = json.load(open('/tmp/mercato_op.json'))
            mv = {v['tipo']: v for v in op['market_moves']}
            assert mv['svincolo']['nome'] == 'Contini' and mv['acquisto']['nome'] == 'Bleve' and mv['acquisto']['slot_a'] == 3
            assert op['crediti'] == [{'team_id': 'team-Valerio', 'prima': 73, 'dopo': 68}]
            mo = modello()
            print('  modello dopo:', mo['posto3'], mo['crediti'], '| Contini nel LISTONE:', 'Contini' in mo['listone'], '| Bleve:', 'Bleve' in mo['listone'])
            assert mo['posto3'] == 'Bleve' and mo['crediti'] == 68 and 'Contini' in mo['listone'] and 'Bleve' not in mo['listone']
            # svincolati e rosa dopo l'operazione
            await pg.goto(BASE + '#/mercato'); await pg.wait_for_timeout(1000)
            await pg.fill('[data-mf="q"]', ''); await pg.wait_for_timeout(200)
            nomi = [x.strip() for x in await pg.locator('tr[data-svinc] td:first-child b').all_inner_texts()]
            assert 'Contini' in nomi and 'Bleve' not in nomi and await pg.locator('.op-corso').count() == 0
            await pg.goto(BASE + '#/squadre/rosa'); await pg.wait_for_timeout(1000)
            rosa = await pg.inner_text('#view')
            assert 'Bleve' in rosa and 'Contini' not in rosa and '68' in await pg.inner_text('.tiles'), rosa[:200]
            print('  rosa di Valerio: Bleve dentro, Contini fuori, 68 crediti')
            # operazioni: l'elenco da riportare, poi l'annullamento
            await pg.goto(BASE + '#/mercato/operazioni'); await pg.wait_for_timeout(1000)
            testo = await pg.inner_text('#view')
            print('  operazioni:', testo.replace(chr(10), ' ')[:260])
            assert 'ROSE, riga 4: Contini → Bleve, costo 5' in testo and 'da riportare' in testo
            assert 'VALERIO | Scarto (-0) di CONTINI' in testo and 'VALERIO | Acquisto (-5) di BLEVE' in testo and 'Crediti: VALERIO 73 → 68' in testo
            await pg.click('[data-op-annulla]'); await pg.wait_for_timeout(400)
            assert 'Contini torna a Valerio' in await pg.inner_text('.sheet')
            await pg.click('.sheet [data-act="go"]'); await pg.wait_for_timeout(3000)
            mo = modello()
            print('  modello dopo l\'annullamento:', mo['posto3'], mo['crediti'])
            assert mo['posto3'] == 'Contini' and mo['crediti'] == 73 and 'Bleve' in mo['listone'] and 'Contini' not in mo['listone']
            assert 'annullata' in await pg.inner_text('#view')
            # di nuovo, tutta dal foglio dell'operazione; poi il file di giornata che ancora non la contiene
            await pg.goto(BASE + '#/mercato/nuova'); await pg.wait_for_timeout(1000)
            await pg.select_option('[data-opa="acTeam"]', 'team-Valerio'); await pg.wait_for_timeout(200)
            await pg.type('[data-opa="acQ"]', 'Blev'); await pg.wait_for_timeout(300)
            assert await pg.evaluate("document.activeElement.dataset.opa") == 'acQ', 'la ricerca perde il cursore'
            await pg.click('.trovati .chip:has-text("Bleve")'); await pg.wait_for_timeout(300)
            assert await pg.input_value('[data-opi="acquisti.0.team_id"]') == 'team-Valerio'
            await pg.fill('[data-opi="acquisti.0.costo"]', '5')
            await pg.select_option('[data-opa="svTeam"]', 'team-Valerio'); await pg.wait_for_timeout(200)
            await pg.select_option('[data-opa="svGioc"]', 'pl-team-Valerio-3'); await pg.click('[data-opx="add-sv"]'); await pg.wait_for_timeout(300)
            await pg.click('[data-opx="conferma"]'); await pg.wait_for_timeout(2500)
            await pg.click('#userBtn'); await pg.wait_for_timeout(200)
            await pg.set_input_files('#roundFile', XLS); await pg.wait_for_timeout(2500)
            ante = await pg.inner_text('.sheet')
            print('  anteprima del file:', [r for r in ante.split(chr(10)) if 'Mercato' in r])
            assert 'non ancora' in ante and 'Valerio svincola Contini; Bleve a Valerio' in ante
            await pg.click('.sheet [data-act="go"]'); await pg.wait_for_timeout(2500)
            dal = json.load(open('/tmp/mercato_dal_file.json'))
            diff = await pg.inner_text('.sheet')
            print('  dal file:', dal, '|', diff.replace(chr(10), ' ')[:160])
            assert dal['listone'] == 302 and 'non ancora nel file' in diff and 'posto 3' in diff
        await apri(pw, {'ADMIN': '1', 'PRELOAD': '1', 'FC': FC, 'FORMAZIONI': FORMAZIONI}, s13, '13 mercato: amministratore')

        # 14) mercato per chi gioca: guarda ma non tocca; e il database senza 11_mercato.sql
        async def s14(pg):
            await login(pg)
            await pg.goto(BASE + '#/mercato'); await pg.wait_for_timeout(1000)
            await pg.click('tr[data-svinc] >> nth=0'); await pg.wait_for_timeout(500)
            assert await pg.locator('.sheet [data-op="team"]').count() == 0 and await pg.locator('.sheet [data-act="go"]').count() == 0
            print('  giocatore: vede il giocatore, niente operazione')
            await pg.click('.sheet [data-act="close"]')
            await pg.goto(BASE + '#/mercato/operazioni'); await pg.wait_for_timeout(800)
            assert 'Ancora nessuna operazione' in await pg.inner_text('#view') and await pg.locator('[data-op-annulla]').count() == 0
            assert 'operazione' not in (await pg.inner_text('.schede')).lower().replace('operazioni', '')
            await pg.goto(BASE + '#/mercato/nuova'); await pg.wait_for_timeout(800)
            assert await pg.locator('#opBuilder').count() == 0 and await pg.locator('tr[data-svinc]').count() > 0
            await pg.goto(BASE + '#/squadre/rosa'); await pg.wait_for_timeout(1000)
            meret = (await pg.inner_text('.prow:has-text("Meret") .who')).replace(chr(10), ' | ').replace('\xa0', ' ')
            print('  rosa:', meret)
            assert '35 cr' in meret and '3° anno · penale 7' in meret
            assert 'penale di svincolo (il costo diviso 3 al 1° anno, 4 al 2°, 5 al 3°)' in await pg.inner_text('#view')
            assert not await pg.evaluate('document.documentElement.scrollWidth > document.documentElement.clientWidth')
        await apri(pw, {'FC': FC}, s14, '14 mercato: chi gioca')

        async def s15(pg):
            await login(pg)
            await pg.goto(BASE + '#/mercato'); await pg.wait_for_timeout(1000)
            t = await pg.inner_text('#view')
            print('  senza 11_mercato.sql:', t.replace(chr(10), ' ')[:140])
            assert '11_mercato.sql' in t
        await apri(pw, {'ADMIN': '1', 'NOMERCATO': '1'}, s15, '15 mercato: database da aggiornare')

        # 16) un giocatore della formazione salvata è stato svincolato: avviso e stato «da rifare»
        async def s16(pg):
            await login(pg); await pg.wait_for_timeout(600)
            verde = (await pg.inner_text('#schieraBig')).replace(chr(10), ' ')
            print('  riquadro verde:', verde)
            assert 'da rifare' in verde and await pg.locator('#nav .tb-schiera[data-da-fare]').count() == 1
            await pg.click('#nav .tb-schiera'); await pg.wait_for_timeout(1000)
            avviso = (await pg.inner_text('#schNotices')).replace(chr(10), ' ')
            meta = await pg.inner_text('#fileMeta')
            print('  Schiera:', meta, '|', avviso[:170])
            assert 'La tua formazione ha un posto vuoto:' in avviso and 'è stato svincolato' in avviso and 'da rifare' in meta
            assert 'Formazione salvata il' not in avviso
            await pg.evaluate("location.hash = '#/giornata/formazioni'"); await pg.wait_for_timeout(1000)
            chip = (await pg.inner_text('.sq-sel .chip >> nth=0')).replace(chr(10), ' ')
            pan = (await pg.inner_text('.form-pan:visible')).replace(chr(10), ' ')
            print('  Formazioni:', chip, '|', pan[:90])
            assert chip.startswith('Valerio') and 'da rifare' in chip and 'svincolato' in pan
            # salva di nuovo (anche incompleta): l'avviso e il pallino spariscono
            await pg.evaluate("location.hash = '#/schiera'"); await pg.wait_for_timeout(800)
            await pg.click('#saveBtn'); await pg.wait_for_timeout(500)
            if await pg.locator('[data-act="save"]').count():
                await pg.click('[data-act="save"]')
            await pg.wait_for_timeout(1500)
            meta = await pg.inner_text('#fileMeta')
            print('  dopo il salvataggio:', meta, '| pallino:', await pg.locator('#nav .tb-schiera[data-da-fare]').count())
            assert 'salvata' in meta and 'da rifare' not in meta
            assert await pg.locator('#nav .tb-schiera[data-da-fare]').count() == 0
        await apri(pw, {'PRELOAD': '1', 'VUOTO': '1', 'FORMAZIONI': FORMAZIONI}, s16, '16 formazione da rifare')

        # 17) operazioni composte: scambio D↔A con crediti, svincolo con rimborso, acquisti in un
        #     altro ruolo con i limiti delle rose, cessione senza contropartita, annullamento
        def rose_modello():
            js = ("const E=require(process.argv[1]),fs=require('fs');const wb=E.load(new Uint8Array(fs.readFileSync('/tmp/modello_mercato.xls')));"
                  "const g=wb.grid('ROSE'),o={},cr={};for(let b=0;b<8;b++){const t=g.str(0,b*3);cr[t]=g.num(0,b*3+1);o[t]={};"
                  "for(let r=1;r<=31;r++)o[t][r]=[g.str(r,b*3),g.num(r,b*3+1),g.num(r,b*3+2)]}"
                  "const L=wb.grid('LISTONE'),l=[];for(let r=1;r<400;r++){const n=L.str(r,1);if(n)l.push(n)}"
                  "console.log(JSON.stringify({rose:o,crediti:cr,listone:l}))")
            return json.loads(subprocess.run(['node', '-e', js, ENGINE], capture_output=True, text=True, check=True).stdout)

        async def s17(pg):
            for f in ('/tmp/modello_mercato.xls', '/tmp/mercato_op.json', '/tmp/mercato_richiesta.json'):
                if os.path.exists(f):
                    os.remove(f)
            await login(pg)
            await pg.goto(BASE + '#/mercato/nuova'); await pg.wait_for_timeout(1200)
            assert await pg.locator('#opBuilder').count() == 1 and await pg.is_disabled('[data-opx="conferma"]')

            async def cedi(da, gioc, a):
                await pg.select_option('[data-opa="ceDa"]', da); await pg.wait_for_timeout(150)
                await pg.select_option('[data-opa="ceGioc"]', gioc); await pg.select_option('[data-opa="ceA"]', a)
                await pg.click('[data-opx="add-ce"]'); await pg.wait_for_timeout(250)

            async def svincola(team, gioc, costo):
                await pg.select_option('[data-opa="svTeam"]', team); await pg.wait_for_timeout(150)
                await pg.select_option('[data-opa="svGioc"]', gioc); await pg.click('[data-opx="add-sv"]'); await pg.wait_for_timeout(250)
                n = await pg.locator('[data-opi^="svincoli."][data-opi$=".costo"]').count()
                await pg.fill(f'[data-opi="svincoli.{n - 1}.costo"]', str(costo)); await pg.wait_for_timeout(100)

            async def compra(team, nome, costo):
                await pg.select_option('[data-opa="acTeam"]', team); await pg.wait_for_timeout(150)
                await pg.fill('[data-opa="acQ"]', nome); await pg.wait_for_timeout(250)
                await pg.click(f'.trovati .chip:has-text("{nome}")'); await pg.wait_for_timeout(250)
                n = await pg.locator('[data-opi^="acquisti."][data-opi$=".costo"]').count()
                await pg.fill(f'[data-opi="acquisti.{n - 1}.costo"]', str(costo)); await pg.wait_for_timeout(100)

            async def conferma():
                assert await pg.is_enabled('[data-opx="conferma"]'), await pg.inner_text('#opBuilder')
                await pg.click('[data-opx="conferma"]'); await pg.wait_for_timeout(3000)
                return (await pg.inner_text('#notices')).replace(chr(10), ' ')

            # 1) scambio: Davis K. (A, Valerio) per Miranda J. (D, Massimo) più 5 crediti da Valerio a Massimo;
            #    il costo di Davis resta il suo (40), quello di Miranda si cambia a mano (2 → 3)
            await cedi('team-Valerio', 'pl-team-Valerio-25', 'team-Massimo')
            await cedi('team-Massimo', 'pl-team-Massimo-5', 'team-Valerio')
            assert await pg.input_value('[data-opi="cessioni.0.costo"]') == '40' and await pg.input_value('[data-opi="cessioni.1.costo"]') == '2'
            sub = (await pg.inner_text('[data-pen="cessioni.0"]')).replace('\xa0', ' ')
            assert sub == '2° anno · penale 10', sub
            await pg.fill('[data-opi="cessioni.1.costo"]', '3')
            sub = (await pg.inner_text('[data-pen="cessioni.1"]')).replace('\xa0', ' ')
            assert sub == '3° anno · penale 1', sub     # Miranda J. resta al 3° anno: 3/5 = 1
            await pg.click('[data-opx="add-cr"]'); await pg.wait_for_timeout(200)
            await pg.select_option('[data-opi="crediti.0.da"]', 'team-Valerio'); await pg.select_option('[data-opi="crediti.0.a"]', 'team-Massimo')
            await pg.fill('[data-opi="crediti.0.crediti"]', '5'); await pg.wait_for_timeout(150)
            sim = (await pg.inner_text('#opSim')).replace(chr(10), ' ')
            print('  scambio:', sim)
            assert 'D 9→10' in sim and 'A 7→6' in sim and '73 → 68' in sim and '62 → 67' in sim and 'D 9→8' in sim and 'A 6→7' in sim
            for w in (390, 1100):
                await pg.set_viewport_size({'width': w, 'height': 900}); await pg.wait_for_timeout(250)
                assert not await pg.evaluate('document.documentElement.scrollWidth > document.documentElement.clientWidth'), w
            await pg.set_viewport_size({'width': 390, 'height': 900})
            avvisi = await conferma()
            print('  avvisi:', avvisi[:220])
            assert 'Davis K. da Valerio a Massimo; Miranda J. da Massimo a Valerio; 5 crediti da Valerio a Massimo' in avvisi
            req = json.load(open('/tmp/mercato_richiesta.json'))
            assert req['cessioni'] == [{'player_id': 'pl-team-Valerio-25', 'team_id': 'team-Massimo'},
                                       {'player_id': 'pl-team-Massimo-5', 'team_id': 'team-Valerio', 'costo': 3}], req['cessioni']
            op = json.load(open('/tmp/mercato_op.json'))
            anni = {v['nome']: (v['anno'], v['valore']) for v in op['market_moves'] if v['tipo'] == 'cessione'}
            assert anni == {'Davis K.': (2, 10), 'Miranda J.': (3, 1)}, anni
            mo = rose_modello()
            V, M = mo['rose']['VALERIO'], mo['rose']['MASSIMO']
            print('  modello: Valerio 14', V['14'], '25', V['25'], '| Massimo 5', M['5'], '31', M['31'], '| crediti', mo['crediti']['VALERIO'], mo['crediti']['MASSIMO'])
            assert V['14'][:2] == ['Miranda J.', 3] and V['25'][:2] == ['', None] and M['31'][:2] == ['Davis K.', 40] and M['5'][0] == ''
            # il secondo numero è la formula della riga: si ricalcola dal costo
            assert isinstance(V['14'][2], (int, float)) and isinstance(M['31'][2], (int, float)) and M['31'][2] in (8, 10, 13)
            assert mo['crediti']['VALERIO'] == 68 and mo['crediti']['MASSIMO'] == 67

            # 2) svincolo senza acquisto, con rimborso: Ramon (D) da Valerio, costo -1
            await pg.goto(BASE + '#/mercato/nuova'); await pg.wait_for_timeout(1000)
            await pg.select_option('[data-opa="svTeam"]', 'team-Valerio'); await pg.wait_for_timeout(150)
            voce = await pg.eval_on_selector('[data-opa="svGioc"] option[value="pl-team-Valerio-1"]', 'e => e.textContent')
            assert voce == 'P · Meret · 35 cr · 3° anno · penale 7', voce
            await pg.select_option('[data-opa="svGioc"]', 'pl-team-Valerio-6'); await pg.click('[data-opx="add-sv"]'); await pg.wait_for_timeout(250)
            assert await pg.input_value('[data-opi="svincoli.0.costo"]') == '1', 'lo svincolo propone la penale di Ramon (2/3 = 1)'
            assert '1° anno · penale 1' in (await pg.inner_text('.mov:has-text("Ramon")')).replace('\xa0', ' ')
            await pg.click('[data-opx="togli"][data-k="svincoli"][data-i="0"]'); await pg.wait_for_timeout(200)
            await svincola('team-Valerio', 'pl-team-Valerio-6', -1)
            sim = (await pg.inner_text('#opSim')).replace(chr(10), ' ')
            assert '68 → 69' in sim and 'D 10→9' in sim, sim
            avvisi = await conferma()
            assert 'Valerio svincola Ramon' in avvisi and 'Valerio 68 → 69' in avvisi, avvisi[:200]

            # 3) acquisti in un altro ruolo: via Couto (D), dentro un attaccante e un centrocampista:
            #    i centrocampisti sarebbero 11 (massimo 10), la conferma resta spenta finché non si toglie
            await pg.goto(BASE + '#/mercato/nuova'); await pg.wait_for_timeout(1000)
            await svincola('team-Valerio', 'pl-team-Valerio-5', 0)
            await compra('team-Valerio', 'Borrelli', 2)
            sub = (await pg.inner_text('[data-pen="acquisti.0"]')).replace('\xa0', ' ')
            assert sub == '1° anno · penale 1', sub
            await compra('team-Valerio', 'Addai', 1)
            sim = (await pg.inner_text('#opSim')).replace(chr(10), ' ')
            print('  troppi centrocampisti:', sim)
            assert 'centrocampisti 11 (massimo 10)' in sim and await pg.locator('.sim.ko').count() == 1 and await pg.is_disabled('[data-opx="conferma"]')
            await pg.click('[data-opx="togli"][data-k="acquisti"][data-i="1"]'); await pg.wait_for_timeout(250)
            sim = (await pg.inner_text('#opSim')).replace(chr(10), ' ')
            assert 'D 9→8' in sim and 'A 6→7' in sim and '69 → 67' in sim and await pg.locator('.sim.ko').count() == 0, sim
            avvisi = await conferma()
            assert 'Valerio svincola Couto; Borrelli a Valerio' in avvisi, avvisi[:200]
            mo = rose_modello()
            V = mo['rose']['VALERIO']
            print('  modello: Valerio 5', V['5'], '6', V['6'], '25', V['25'], '| crediti', mo['crediti']['VALERIO'])
            assert V['5'][0] == '' and V['6'][0] == '' and V['25'][:2] == ['Borrelli', 2] and mo['crediti']['VALERIO'] == 67
            assert 'Ramon' in mo['listone'] and 'Couto' in mo['listone'] and 'Borrelli' not in mo['listone']

            # 4) cessione senza contropartita: Viery (D) da Giuseppe a Massimo; poi si annulla
            await pg.goto(BASE + '#/mercato/nuova'); await pg.wait_for_timeout(1000)
            await cedi('team-Giuseppe', 'pl-team-Giuseppe-14', 'team-Massimo')
            sim = (await pg.inner_text('#opSim')).replace(chr(10), ' ')
            assert 'rosa 29 → 28' in sim and 'rosa 29 → 29' not in sim and 'D 8→9' in sim, sim
            avvisi = await conferma()
            assert 'Viery da Giuseppe a Massimo' in avvisi, avvisi[:200]
            mo = rose_modello()
            assert mo['rose']['MASSIMO']['5'][:2] == ['Viery', 1] and mo['rose']['GIUSEPPE']['14'][0] == ''

            # l'elenco da riportare, nel vostro formato
            await pg.goto(BASE + '#/mercato/operazioni'); await pg.wait_for_timeout(1000)
            testo = await pg.inner_text('#view')
            print('  da riportare:', [r for r in testo.split(chr(10)) if 'Registro' in r])
            assert '[VALERIO] --- [MASSIMO] | Scambio: [DAVIS K.] --- [MIRANDA J.] (+5 crediti a MASSIMO)' in testo
            assert 'VALERIO · ROSE, riga 15: scrivi Miranda J., costo 3, 3° anno (secondo numero = costo/5 = 1); riga 26: togli Davis K. (lascia vuota)' in testo
            assert 'MASSIMO · ROSE, riga 6: togli Miranda J. (lascia vuota); riga 32: scrivi Davis K., costo 40, 2° anno (secondo numero = costo/4 = 10)' in testo
            assert 'riga 26: scrivi Borrelli, costo 2, 1° anno (secondo numero = costo/3 = 1)' in testo
            assert 'Valerio → Massimo · 2° anno' in testo
            assert 'VALERIO | Scarto (+1) di RAMON' in testo and 'VALERIO | Acquisto (-2) di BORRELLI' in testo
            assert '[GIUSEPPE] --- [MASSIMO] | Cessione: [VIERY]' in testo
            assert await pg.locator('[data-op-annulla]').count() == 1
            await pg.click('[data-op-annulla]'); await pg.wait_for_timeout(400)
            assert 'Viery torna da Massimo a Giuseppe' in await pg.inner_text('.sheet')
            await pg.click('.sheet [data-act="go"]'); await pg.wait_for_timeout(3000)
            mo = rose_modello()
            assert mo['rose']['MASSIMO']['5'][0] == '' and mo['rose']['GIUSEPPE']['14'][:2] == ['Viery', 1]
            print('  annullata la cessione: Viery di nuovo a Giuseppe nel modello')
            # «È già nel file» per lo svincolo di Ramon
            n0 = await pg.locator('.tag:has-text("da riportare")').count()
            await pg.click('.op:has-text("Ramon") [data-op-riportata]'); await pg.wait_for_timeout(1200)
            assert await pg.locator('.tag:has-text("da riportare")').count() == n0 - 1 and await pg.locator('.op:has-text("Ramon") .tag.ok').count() == 1
            # Massimo ha ora 28 giocatori, 7 attaccanti: un attaccante in più non passa
            await pg.goto(BASE + '#/mercato/nuova'); await pg.wait_for_timeout(1000)
            await compra('team-Massimo', 'Bobcek', 1)
            sim = (await pg.inner_text('#opSim')).replace(chr(10), ' ')
            assert 'attaccanti 8 (massimo 7)' in sim and await pg.is_disabled('[data-opx="conferma"]'), sim
            await pg.click('[data-opx="svuota"]'); await pg.wait_for_timeout(200)
            assert await pg.locator('.mov').count() == 0 and 'Nuova operazione' in await pg.inner_text('.schede')
        await apri(pw, {'ADMIN': '1', 'FORMAZIONI': FORMAZIONI}, s17, '17 mercato: operazioni composte')

        # 18) il database senza 13_mercato_operazioni.sql: niente operazioni nuove, il resto va
        async def s18(pg):
            await login(pg)
            await pg.goto(BASE + '#/mercato/nuova'); await pg.wait_for_timeout(1000)
            t = await pg.inner_text('#view')
            assert '13_mercato_operazioni.sql' in t and await pg.locator('#opBuilder').count() == 0, t[:200]
            await pg.goto(BASE + '#/mercato/operazioni'); await pg.wait_for_timeout(800)
            assert 'Ancora nessuna operazione' in await pg.inner_text('#view')
            await pg.goto(BASE + '#/squadre/rosa'); await pg.wait_for_timeout(1000)
            n = await pg.locator('.prow:has-text("Meret")').count()
            riga = (await pg.inner_text('.prow:has-text("Meret") >> nth=0')).replace(chr(10), ' | ') if n else (await pg.inner_text('#view'))[:200]
            print('  rosa senza 13:', n, riga)
            assert n == 1 and '° anno' not in riga
            print('  senza 13: avviso, le operazioni e la rosa si vedono')
        await apri(pw, {'ADMIN': '1', 'NOOP13': '1'}, s18, '18 mercato: database senza 13')

        # 19) la simulazione della giornata in corso (chi gioca): voti ufficiali già caricati per
        # alcune squadre di Serie A, voti scritti a mano, s.v., 6 politico, fattore campo, memoria
        # del browser, Azzera; dalla Home, da Giornata e da Schiera; niente scorrimento di lato
        CONTO = '''() => {
          const giro = lato => [...document.querySelectorAll('.sim-r[data-lato="' + lato + '"]')].map(r => {
            const tipo = r.dataset.tipo, b = r.querySelector('.badge').textContent.trim();
            let fv = null;
            if (tipo === 'uff') fv = +r.querySelector('.uff').textContent.replace(',', '.');
            else if (tipo === 'tuo') fv = +r.querySelector('input').value.replace(',', '.');
            else if (tipo === 'pol') fv = 6;
            return { pos: +r.dataset.pos, ruolo: b, fantavoto: fv };
          });
          const mod = k => document.querySelector('.tabellone .sq.' + k + ' > span').textContent.trim();
          const campo = document.querySelector('[data-sim-campo]').checked;
          const r = Simula.partita({ slots: giro('casa'), modulo: mod('sx') }, { slots: giro('fuori'), modulo: mod('dx') }, { fattoreCampo: campo });
          const tot = [...document.querySelectorAll('.sheet [data-sim-esito] .cr.tot b')].map(b => b.textContent);
          const fmt = v => String(Math.round(v * 100) / 100).replace('.', ',');
          return { atteso: [fmt(r.casa.totale), fmt(r.fuori.totale), r.casa.gol + '–' + r.fuori.gol], mostrato: tot.concat([document.querySelector('[data-sim-ris]').textContent]),
                   tipi: [...document.querySelectorAll('.sim-r')].reduce((a, x) => { a[x.dataset.tipo] = (a[x.dataset.tipo] || 0) + 1; return a; }, {}) };
        }'''

        async def s19(pg):
            # la simulazione della sola partita, con la sezione Simula spenta (?sim=0)
            B0 = BASE + '?sim=0'
            await pg.goto(B0); await pg.wait_for_timeout(400)
            await login(pg)
            # Home: il pulsante per la propria partita della giornata in corso
            assert await pg.locator('#view [data-sim]').count() == 1, 'manca «Simula la tua partita» in Home'
            await pg.click('#view [data-sim]'); await pg.wait_for_timeout(900)
            testa = await pg.inner_text('.sheet .sheet-h')
            assert 'simulazione' in testa and 'VALERIO' in testa.upper() and 'SEBI' in testa.upper(), testa
            # si parte dall'avversario (Valerio gioca in casa)
            assert await pg.get_attribute('[data-sim-lato="fuori"]', 'aria-pressed') == 'true'
            assert await pg.locator('[data-sim-pan="fuori"]').is_visible() and not await pg.locator('[data-sim-pan="casa"]').is_visible()
            c = await pg.evaluate(CONTO)
            print('  righe per provenienza:', c['tipi'])
            assert c['tipi'].get('uff', 0) >= 1 and c['tipi'].get('pol', 0) >= 1 and c['tipi'].get('uff-sv', 0) >= 1, c['tipi']
            assert await pg.locator('.sim-r[data-tipo="uff"] input').count() == 0, 'un voto ufficiale non si cambia'
            fonte = await pg.inner_text('.sheet .sheet-b')
            assert 'Voti ufficiali caricati' in fonte and 'Fantacalcio.it' in fonte, fonte[-300:]
            # un fantavoto scritto a mano e un titolare che non gioca, nella squadra avversaria
            libere = await pg.eval_on_selector_all('[data-sim-pan="fuori"] .sim-r[data-tipo="pol"]', 'l => l.filter(r => r.querySelector("input")).map(r => r.dataset.pos)')
            assert len(libere) >= 3 and any(int(x) <= 11 for x in libere[1:]), libere
            riga = lambda pos: pg.locator(f'[data-sim-pan="fuori"] .sim-r[data-pos="{pos}"]')
            pos_a = libere[0]
            riga_a = riga(pos_a)
            await riga_a.locator('input').fill('8,5'); await pg.wait_for_timeout(200)
            assert await riga_a.get_attribute('data-tipo') == 'tuo' and 'voto tuo' in await riga_a.inner_text()
            # un titolare (posti 1-11) senza voto ufficiale: s.v.
            pos_b = next(x for x in libere[1:] if int(x) <= 11)
            riga_b = riga(pos_b)
            await riga_b.locator('[data-sim-sv]').click(); await pg.wait_for_timeout(200)
            assert await riga_b.get_attribute('data-tipo') == 'tuo-sv' and await riga_b.locator('input').is_disabled()
            # un valore che non è un numero non conta
            terza = riga(next(x for x in libere[1:] if x != pos_b))
            await terza.locator('input').fill('sei'); await pg.wait_for_timeout(150)
            assert await terza.locator('input').get_attribute('aria-invalid') == 'true' and await terza.get_attribute('data-tipo') == 'pol'
            await terza.locator('input').fill('')
            # Simula punteggio
            assert not await pg.locator('[data-sim-esito]').is_visible()
            await pg.click('[data-sim-go]'); await pg.wait_for_timeout(400)
            assert await pg.locator('[data-sim-esito]').is_visible()
            c = await pg.evaluate(CONTO)
            print('  risultato:', c['mostrato'], '| ricalcolato:', c['atteso'])
            assert c['mostrato'] == c['atteso'], c
            esito_b = await riga_b.get_attribute('data-esito')
            entrati = await pg.locator('[data-sim-pan="fuori"] .sim-r[data-esito="entra"]').count()
            print('  il titolare s.v.:', esito_b, '| entrati:', entrati, '|', (await riga_b.inner_text()).replace(chr(10), ' ')[:90])
            assert esito_b in ('esce', 'ufficio') and (esito_b != 'esce' or entrati >= 1)
            numeri = await pg.inner_text('[data-sim-esito]')
            assert 'Fattore campo' in numeri and 'Bonus modulo' in numeri and 'Sostituzioni' in numeri and 'tuoi' in numeri, numeri
            # il fattore campo si può togliere: la casa perde 2 punti
            casa_prima = float(c['mostrato'][0].replace(',', '.'))
            await pg.click('[data-sim-campo]'); await pg.wait_for_timeout(300)
            c2 = await pg.evaluate(CONTO)
            assert c2['mostrato'] == c2['atteso'] and abs(float(c2['mostrato'][0].replace(',', '.')) - (casa_prima - 2)) < 0.01, (c, c2)
            print('  senza fattore campo:', c2['mostrato'])
            largo = await pg.eval_on_selector('.sheet', 'e => e.scrollWidth > e.clientWidth')
            assert not largo, 'la simulazione scorre di lato'
            # la squadra di casa
            await pg.click('[data-sim-lato="casa"]'); await pg.wait_for_timeout(150)
            assert await pg.locator('[data-sim-pan="casa"]').is_visible() and await pg.locator('[data-sim-pan="casa"] .sim-r').count() >= 11
            # resta nel browser: si ricarica la pagina e si riapre da Giornata → Partite
            await pg.reload(); await pg.wait_for_timeout(1200)
            await pg.goto(B0 + '#/giornata'); await pg.wait_for_timeout(900)
            await pg.click('#view .chip[data-gio="14"]'); await pg.wait_for_timeout(700)
            nota = await pg.inner_text('#view')
            assert 'simulare il risultato' in nota, nota[:300]
            await pg.click('#view .match:has-text("Valerio")'); await pg.wait_for_timeout(900)
            await pg.click('.sheet [data-sim]'); await pg.wait_for_timeout(900)
            riga_a = pg.locator(f'[data-sim-pan="fuori"] .sim-r[data-pos="{pos_a}"]')
            assert await riga_a.locator('input').input_value() == '8,5' and await riga_a.get_attribute('data-tipo') == 'tuo'
            assert await pg.locator(f'[data-sim-pan="fuori"] .sim-r[data-pos="{pos_b}"]').get_attribute('data-tipo') == 'tuo-sv'
            assert not await pg.is_checked('[data-sim-campo]'), 'il fattore campo tolto deve restare tolto'
            print('  dopo il ricaricamento: voti, s.v. e fattore campo come prima')
            # Azzera
            await pg.click('[data-sim-azzera]'); await pg.wait_for_timeout(300)
            assert await riga_a.locator('input').input_value() == '' and await riga_a.get_attribute('data-tipo') == 'pol'
            assert await pg.is_checked('[data-sim-campo]')
            await pg.click('.sheet [data-act="close"]')
            # Schiera: il pulsante nella sezione
            await pg.goto(B0 + '#/schiera'); await pg.wait_for_timeout(1200)
            assert await pg.locator('#simBtn').is_visible(), 'manca «Simula la partita» in Schiera'
            await pg.click('#simBtn'); await pg.wait_for_timeout(900)
            assert 'simulazione' in await pg.inner_text('.sheet .sheet-h')
            await pg.click('.sheet [data-act="close"]')
            # un'altra partita della giornata in corso si simula; una giornata giocata no
            await pg.goto(B0 + '#/giornata'); await pg.wait_for_timeout(700)
            await pg.click('#view .chip[data-gio="14"]'); await pg.wait_for_timeout(700)
            await pg.click('#view .match:has-text("Giuseppe")'); await pg.wait_for_timeout(800)
            await pg.click('.sheet [data-sim]'); await pg.wait_for_timeout(900)
            t = await pg.inner_text('.sheet')
            assert 'simulazione' in t and 'non ha ancora salvato' in t.lower(), t[:300]
            await pg.click('.sheet [data-act="close"]')
            await pg.click('#view .chip[data-gio="13"]'); await pg.wait_for_timeout(700)
            await pg.click('#view .match >> nth=0'); await pg.wait_for_timeout(800)
            assert await pg.locator('.sheet [data-sim]').count() == 0, 'la 13ª è già giocata'
            print('  Home, Giornata e Schiera portano alla simulazione; anche le altre partite della 14ª; la 13ª no')
        await apri(pw, {'PRELOAD': '1', 'MD': '16', 'VOTI': VOTI, 'VOTI_SQUADRE': 'Atalanta,Bologna,Cagliari,Como,Fiorentina,Genoa'}, s19, '19 simulazione: chi gioca')

        # 20) l'amministratore carica l'Excel dei voti della giornata, poi lo toglie
        async def s20(pg):
            await login(pg)
            await pg.click('#userBtn'); await pg.click('#votiBtn')
            await pg.set_input_files('#votiFile', VOTI); await pg.wait_for_timeout(1500)
            ant = await pg.inner_text('.sheet')
            print('  anteprima:', ant.replace(chr(10), ' ')[:220])
            assert '15ª giornata' in ant and 'quella in corso è la 16ª' in ant and '20/20' in ant and 'Fantacalcio' in ant, ant[:400]
            assert await pg.locator('.sheet [data-act="via"]').count() == 0
            await pg.click('.sheet [data-act="go"]'); await pg.wait_for_timeout(1200)
            inv = json.load(open('/tmp/import_voti.json'))
            voti = {v[0]: v for v in inv['voti']}
            print('  inviato:', {k: inv[k] for k in ('matchday', 'file', 'giornata', 'squadre', 'righe')}, '|', (await pg.inner_text('#notices')).replace(chr(10), ' ')[:110])
            assert inv['matchday'] == 16 and inv['giornata'] == 15 and inv['squadre'] == 20 and inv['righe'] >= 150, inv
            # voto + bonus della lega: 6 con due gol subiti = 4; 7 con un rigore segnato (Rf) = 10; 6* = senza voto
            assert voti['Skorupski'][3] == 4, voti.get('Skorupski')
            if 'Zaccagni' in voti: assert voti['Zaccagni'][3] == 10, voti['Zaccagni']
            assert all(v[2] is None and v[3] is None for v in inv['voti'] if v[4]), 'un 6* deve essere senza voto'
            assert 'Voti caricati' in await pg.inner_text('#notices')
            # nella simulazione: tutti hanno giocato, quindi niente più 6 politico
            await pg.goto(BASE + '#/'); await pg.wait_for_timeout(900)
            await pg.click('#view [data-sim]'); await pg.wait_for_timeout(900)
            c = await pg.evaluate(CONTO)
            print('  simulazione dopo il caricamento:', c['tipi'])
            # (nel finto Supabase di Schiera le squadre di Serie A sono inventate: qualcuno gioca in una che non c'è nel file)
            assert c['tipi'].get('uff', 0) >= 15 and c['tipi'].get('pol', 0) <= 3, c['tipi']
            await pg.click('.sheet [data-act="close"]')
            # si tolgono
            await pg.click('#userBtn'); await pg.click('#votiBtn')
            await pg.set_input_files('#votiFile', VOTI); await pg.wait_for_timeout(1500)
            await pg.click('.sheet [data-act="via"]'); await pg.wait_for_timeout(900)
            assert 'Voti della giornata tolti' in await pg.inner_text('#notices')
            await pg.click('#view [data-sim]'); await pg.wait_for_timeout(900)
            c = await pg.evaluate(CONTO)
            assert c['tipi'].get('uff', 0) == 0 and c['tipi'].get('uff-sv', 0) == 0, c['tipi']
            assert 'Nessun voto ufficiale' in await pg.inner_text('.sheet .sheet-b')
            print('  tolti: nella simulazione solo voti a mano e 6 politico')
        try:
            os.remove('/tmp/import_voti.json')
        except Exception:
            pass
        await apri(pw, {'ADMIN': '1', 'PRELOAD': '1', 'MD': '16'}, s20, '20 simulazione: amministratore carica i voti')

        # 21) database senza 14_voti_live.sql: la simulazione va con i soli voti a mano
        async def s21(pg):
            await login(pg)
            await pg.click('#view [data-sim]'); await pg.wait_for_timeout(900)
            t = await pg.inner_text('.sheet .sheet-b')
            assert '14_voti_live.sql' in t, t[-300:]
            await pg.click('[data-sim-go]'); await pg.wait_for_timeout(300)
            c = await pg.evaluate(CONTO)
            assert c['mostrato'] == c['atteso'] and set(c['tipi']) <= {'pol', 'vuoto'}, c
            await pg.click('.sheet [data-act="close"]')
            await pg.click('#userBtn'); await pg.click('#votiBtn')
            await pg.set_input_files('#votiFile', VOTI); await pg.wait_for_timeout(1500)
            await pg.click('.sheet [data-act="go"]'); await pg.wait_for_timeout(900)
            n = await pg.inner_text('#notices')
            assert '14_voti_live.sql' in n, n
            print('  senza 14: simulazione con i soli voti a mano; il caricamento chiede di eseguire 14')
        await apri(pw, {'ADMIN': '1', 'PRELOAD': '1', 'MD': '16', 'NOVOTI': '1'}, s21, '21 simulazione: database senza 14')

        # 22) un posto rimasto vuoto (giocatore svincolato) è un titolare senza voto del suo ruolo
        async def s22(pg):
            await login(pg)
            await pg.click('#view [data-sim]'); await pg.wait_for_timeout(900)
            vuoto = pg.locator('[data-sim-pan="casa"] .sim-r[data-tipo="vuoto"]')
            assert await vuoto.count() == 1 and await vuoto.get_attribute('data-pos') == '5', await vuoto.count()
            assert 'svincolato' in await vuoto.inner_text()
            await pg.click('[data-sim-go]'); await pg.wait_for_timeout(300)
            c = await pg.evaluate(CONTO)
            assert c['mostrato'] == c['atteso'], c
            # Valerio non ha panchina: il posto vuoto prende il 3 d'ufficio
            assert await vuoto.get_attribute('data-esito') == 'ufficio' and '3 d’ufficio' in await vuoto.inner_text()
            print('  posto vuoto:', (await vuoto.inner_text()).replace(chr(10), ' '), '|', c['mostrato'])
        await apri(pw, {'PRELOAD': '1', 'VUOTO': '1', 'MD': '16'}, s22, '22 simulazione: posto vuoto')

        # 23) Simula a giornata cominciata: riquadro, sezione, se finisse così, La sfida,
        # pulsante fisso, voti scritti che contano ovunque e restano
        async def s23(pg):
            await login(pg); await pg.wait_for_timeout(1500)
            lb = pg.locator('#liveBox')
            assert await lb.is_visible() and not await pg.locator('#schieraBig').is_visible(), 'manca il riquadro della giornata in corso'
            t = await lb.inner_text()
            assert 'GIORNATA 14' in t.upper() and 'Simula' in t and 'Schiera' in t, t
            assert await pg.locator('#liveBox .lv-dot').count() == 1, 'con i voti ufficiali c’è il pallino'
            # in Home il pulsante non c'è finché si vede il riquadro
            assert not await pg.locator('#simFab').is_visible()
            # in Classifiche c'è; scorrendo in giù scivola via, in su torna
            await pg.goto(BASE + '#/classifiche'); await pg.wait_for_timeout(1200)
            fab = pg.locator('#simFab')
            assert await fab.is_visible() and await fab.get_attribute('href') == '#/simula'
            for _ in range(6): await pg.mouse.wheel(0, 80); await pg.wait_for_timeout(60)
            await pg.wait_for_timeout(500)
            assert 'via' in (await fab.get_attribute('class')), 'scorrendo in giù il pulsante resta'
            for _ in range(3): await pg.mouse.wheel(0, -40); await pg.wait_for_timeout(60)
            await pg.wait_for_timeout(500)
            assert 'via' not in (await fab.get_attribute('class')), 'scorrendo in su il pulsante non torna'
            # la sezione Simula
            await fab.click(); await pg.wait_for_timeout(1500)
            assert await pg.locator('.lv-card .lv-score').count() == 1 and await pg.locator('#view .lv-row').count() == 3
            assert not await pg.locator('#simFab').is_visible(), 'in Simula il pulsante non serve'
            prima = (await pg.inner_text('.lv-card .lv-score .ris b')).strip()
            schede = await pg.eval_on_selector_all('[data-sefin]', 'l => l.map(x => x.dataset.sefin)')
            assert schede == ['camp', 'cdl', 'coppa', 'playoff'], schede
            await pg.click('[data-sefin="coppa"]'); await pg.wait_for_timeout(200)
            coppa = pg.locator('[data-sefin-pan="coppa"]')
            assert await coppa.is_visible() and await coppa.locator('tbody tr').count() == 8 and await coppa.locator('.match').count() == 4
            await pg.click('[data-sefin="playoff"]'); await pg.wait_for_timeout(200)
            assert await pg.locator('[data-sefin-pan="playoff"] .match').count() == 4
            # voti scritti: due avversari che devono ancora giocare
            await pg.click('.lv-card [data-sim]'); await pg.wait_for_timeout(1000)
            ids = await pg.eval_on_selector_all('.sim-pan:not([hidden]) [data-sim-fv]', 'l => l.slice(0, 4).map(i => i.dataset.simFv)')
            assert len(ids) >= 4, ids
            for pid in ids: await pg.fill(f'.sim-pan:not([hidden]) [data-sim-fv="{pid}"]', '4')
            await pg.wait_for_timeout(400)
            await pg.click('.sheet [data-act="close"]'); await pg.wait_for_timeout(1200)
            dopo = (await pg.inner_text('.lv-card .lv-score .ris b')).strip()
            assert '4 voti tuoi' in await pg.inner_text('.lv-tuoi')
            print('  la tua partita:', prima, '→', dopo, 'con 4 voti tuoi')
            # restano: si ricarica
            await pg.reload(); await pg.wait_for_timeout(2500)
            assert '4 voti tuoi' in await pg.inner_text('.lv-tuoi') and (await pg.inner_text('.lv-card .lv-score .ris b')).strip() == dopo
            # il riquadro della Home li conta
            await pg.goto(BASE + '#/'); await pg.wait_for_timeout(1200)
            assert '4 voti tuoi' in await pg.inner_text('#liveBox')
            # Schiera: si apre su La sfida; i voti tuoi in blu; un giocatore si tocca
            await pg.goto(BASE + '#/schiera'); await pg.wait_for_timeout(1800)
            assert await pg.get_attribute('[data-sfida="sfida"]', 'aria-pressed') == 'true' and not await pg.locator('#app').is_visible()
            assert await pg.locator('#sfidaTop .prow.lv-tuo').count() >= 1
            await pg.click('#sfidaTop .prow.lv-pol >> nth=0'); await pg.wait_for_timeout(1200)
            assert await pg.locator('.sheet .sim-r.lv-qui').count() == 1
            await pg.click('.sheet [data-act="close"]'); await pg.wait_for_timeout(400)
            await pg.click('[data-sfida="form"]'); await pg.wait_for_timeout(500)
            assert await pg.locator('#app').is_visible() and not await pg.locator('#sfidaTop .lv-card').count()
            # si tolgono tutti
            await pg.goto(BASE + '#/simula'); await pg.wait_for_timeout(1500)
            await pg.click('[data-sim-togli]'); await pg.wait_for_timeout(1000)
            assert not await pg.locator('.lv-tuoi').count() and (await pg.inner_text('.lv-card .lv-score .ris b')).strip() == prima
            # con ?sim=0 il sito torna alla sola simulazione della partita
            await pg.goto(BASE + '?sim=0#/'); await pg.wait_for_timeout(1800)
            assert not await pg.locator('#liveBox').is_visible() and await pg.locator('#schieraBig').is_visible()
            print('  riquadro, pulsante, Simula, coppe, La sfida, voti tuoi che restano; ?sim=0 la spegne')
        await apri(pw, {'PRELOAD': '1', 'MD': '16', 'LOCKED': '1', 'TUTTE': '1', 'VOTI': VOTI, 'VOTI_SQUADRE': 'Atalanta,Bologna,Cagliari,Como,Fiorentina,Genoa,Inter,Juventus'}, s23, '23 simula: giornata cominciata')

        # 24) Simula prima del fischio: il riquadro resta quello di Schiera, la sezione c'è
        async def s24(pg):
            await login(pg); await pg.wait_for_timeout(1500)
            assert await pg.locator('#schieraBig').is_visible() and not await pg.locator('#liveBox').is_visible()
            assert not await pg.locator('#simFab').count() or not await pg.locator('#simFab').is_visible()
            assert await pg.locator('#view [data-sim]').count() == 1, 'prima del fischio resta «Simula la tua partita»'
            await pg.click('#altroBtn'); await pg.wait_for_timeout(600)
            prima = await pg.inner_text('.altro-grid a >> nth=0')
            assert 'SIMULA' in prima.upper(), prima
            await pg.click('.altro-grid a >> nth=0'); await pg.wait_for_timeout(1500)
            assert await pg.locator('.lv-card .lv-score .vs').count() == 1, 'senza voti: vs'
            assert await pg.locator('.lv-card .lv-dot').count() == 0, 'senza voti ufficiali niente pallino'
            assert 'Scrivi i voti' in await pg.inner_text('#view')
            # in Schiera niente La sfida prima del fischio
            await pg.goto(BASE + '#/schiera'); await pg.wait_for_timeout(1500)
            assert not await pg.locator('#sfidaTop').is_visible() and await pg.locator('#app').is_visible()
            print('  prima del fischio: riquadro di Schiera, Simula in Altro, niente La sfida')
        await apri(pw, {'PRELOAD': '1', 'MD': '16', 'TUTTE': '1'}, s24, '24 simula: prima del fischio')

        LIVE = {'PRELOAD': '1', 'MD': '16', 'LOCKED': '1', 'TUTTE': '1', 'VOTI': VOTI, 'VOTI_SQUADRE': 'Atalanta,Bologna,Cagliari,Como,Fiorentina,Genoa,Inter,Juventus'}

        # 25) I voti scritti seguono l'account: scritti al telefono, si ritrovano sul
        # computer; tolti da lì, spariscono anche al telefono. Quelli rimasti nel browser
        # da prima (v1) si caricano sull'account al primo accesso.
        async def s25(pg):
            await login(pg); await pg.wait_for_timeout(1500)
            await pg.goto(BASE + '#/simula'); await pg.wait_for_timeout(1500)
            prima = (await pg.inner_text('.lv-card .lv-score .ris b')).strip()
            assert 'si salvano sul tuo account' in await pg.inner_text('#view')
            await pg.click('.lv-card [data-sim]'); await pg.wait_for_timeout(1000)
            assert 'si salvano sul tuo account' in await pg.inner_text('.sheet')
            ids = await pg.eval_on_selector_all('.sim-pan:not([hidden]) [data-sim-fv]', 'l => l.slice(0, 4).map(i => i.dataset.simFv)')
            for pid in ids: await pg.fill(f'.sim-pan:not([hidden]) [data-sim-fv="{pid}"]', '4')
            await pg.click('.sheet [data-sim-campo]')
            await pg.wait_for_timeout(1500)
            r = sim_voti()
            assert len(r) == 1 and r[0]['matchday'] == 16 and sorted(r[0]['dati']['voti']) == sorted(ids), r
            assert list(r[0]['dati']['campo'].values()) == [False], r
            await pg.click('.sheet [data-act="close"]'); await pg.wait_for_timeout(1200)
            dopo = (await pg.inner_text('.lv-card .lv-score .ris b')).strip()
            # l'altro dispositivo: niente nel suo browser, i voti arrivano dall'account
            p2 = await altro_dispositivo(pg)
            await login(p2); await p2.wait_for_timeout(1500)
            await p2.goto(BASE + '#/simula'); await p2.wait_for_timeout(1800)
            assert '4 voti tuoi' in await p2.inner_text('.lv-tuoi'), await p2.inner_text('#view')
            assert (await p2.inner_text('.lv-card .lv-score .ris b')).strip() == dopo
            await p2.click('.lv-card [data-sim]'); await p2.wait_for_timeout(1000)
            assert not await p2.locator('.sheet [data-sim-campo]').is_checked(), 'il fattore campo tolto non è arrivato'
            assert await p2.input_value(f'.sheet [data-sim-fv="{ids[0]}"]') == '4'
            await p2.click('.sheet [data-act="close"]'); await p2.wait_for_timeout(600)
            print('  scritti al telefono, ritrovati sul computer:', prima, '→', dopo)
            # dal computer si tolgono tutti; al telefono, tornando sulla pagina, spariscono
            await p2.click('[data-sim-togli]'); await p2.wait_for_timeout(1500)
            assert sim_voti()[0]['dati'] == {'voti': {}, 'campo': {}}
            await pg.evaluate("document.dispatchEvent(new Event('visibilitychange'))"); await pg.wait_for_timeout(1500)
            assert not await pg.locator('.lv-tuoi').count() and (await pg.inner_text('.lv-card .lv-score .ris b')).strip() == prima
            print('  tolti dal computer, spariti anche al telefono')
            # un browser con i voti di prima (solo nel browser): al primo accesso vanno sull'account
            p3 = await altro_dispositivo(pg)
            await p3.evaluate("id => localStorage.setItem('ilsolitoculo:simula:v1', JSON.stringify({ md: 16, voti: { [id]: 7.5 }, campo: {} }))", ids[1])
            await login(p3); await p3.wait_for_timeout(1500)
            await p3.goto(BASE + '#/simula'); await p3.wait_for_timeout(2500)
            assert '1 voto tuo' in await p3.inner_text('.lv-tuoi')
            assert sim_voti()[0]['dati']['voti'] == {ids[1]: 7.5}, sim_voti()
            chiavi = await p3.evaluate("Object.keys(localStorage).filter(k => k.startsWith('ilsolitoculo:simula'))")
            assert chiavi == ['ilsolitoculo:simula:v2:u1'], chiavi
            # e il primo dispositivo li vede
            await pg.evaluate("document.dispatchEvent(new Event('visibilitychange'))"); await pg.wait_for_timeout(1500)
            assert '1 voto tuo' in await pg.inner_text('.lv-tuoi')
            print('  voti rimasti nel browser caricati sull’account al primo accesso')
        await apri(pw, LIVE, s25, '25 simula: voti legati all’account')

        # 26) Senza db/16 i voti restano nel browser, come prima, e il sito lo dice
        async def s26(pg):
            await login(pg); await pg.wait_for_timeout(1500)
            await pg.goto(BASE + '#/simula'); await pg.wait_for_timeout(1500)
            assert 'restano solo su questo dispositivo' in await pg.inner_text('#view')
            await pg.click('.lv-card [data-sim]'); await pg.wait_for_timeout(1000)
            ids = await pg.eval_on_selector_all('.sim-pan:not([hidden]) [data-sim-fv]', 'l => l.slice(0, 2).map(i => i.dataset.simFv)')
            for pid in ids: await pg.fill(f'.sim-pan:not([hidden]) [data-sim-fv="{pid}"]', '5')
            await pg.wait_for_timeout(1200)
            await pg.click('.sheet [data-act="close"]'); await pg.wait_for_timeout(1000)
            await pg.reload(); await pg.wait_for_timeout(2500)
            assert '2 voti tuoi' in await pg.inner_text('.lv-tuoi')
            print('  senza 16: voti nel browser, restano col ricaricare')
        await apri(pw, {**LIVE, 'NOSIM16': '1'}, s26, '26 simula: senza db/16')

        # 27) Sebot nell'app installata: l'invito in Home, il permesso, l'iscrizione con la chiave
        # della funzione; dal menu si spegne e si riaccende; a ogni ingresso si rinnova
        async def s27(pg):
            await pg.context.add_init_script(finto_push(standalone=True))
            await pg.reload(); await pg.wait_for_timeout(500)
            await login(pg); await pg.wait_for_timeout(1500)
            inv = pg.locator('.sebot-invito')
            assert await inv.is_visible(), 'nell\'app installata c\'è l\'invito di Sebot'
            assert 'Sebot' in await inv.inner_text() and await inv.locator('img.sebot-ico').count() == 1
            await pg.click('.sebot-invito [data-sebot-attiva]'); await pg.wait_for_timeout(1200)
            f = await pg.evaluate('window.__finto')
            st = sebot_stato()
            assert f['richieste'] == 1, f
            assert len(st['iscrizioni']) == 1 and st['iscrizioni'][0]['endpoint'].startswith('https://fcm.googleapis.com/'), st
            assert st['iscrizioni'][0]['dispositivo'].endswith('· app'), st['iscrizioni'][0]['dispositivo']
            assert not await inv.count(), 'l\'invito sparisce'
            assert 'Notifiche di Sebot attive' in await pg.inner_text('body')
            # la chiave usata per iscriversi è quella della funzione
            import urllib.request
            k = json.loads(urllib.request.urlopen(urllib.request.Request('http://localhost:8899/functions/v1/sebot?azione=chiave', method='POST'), timeout=2).read())['chiave']
            assert f['chiavi'] == [k], (f['chiavi'], k)
            # si ricarica: niente invito, l'iscrizione si rinnova da sola (stessa, nessun permesso chiesto)
            v0 = st['iscrizioni'][0]['vista_at']
            await pg.reload(); await pg.wait_for_timeout(2500)
            st = sebot_stato()
            assert not await pg.locator('.sebot-invito').count() and len(st['iscrizioni']) == 1 and st['iscrizioni'][0]['vista_at'] > v0
            assert (await pg.evaluate('window.__finto'))['richieste'] == 1
            # dal menu: attive, si spengono, si riaccendono
            await pg.click('#userBtn'); await pg.click('#sebotBtn'); await pg.wait_for_timeout(800)
            sh = pg.locator('.sheet')
            assert 'una mail il giorno prima alle 9' in await sh.inner_text() and 'valerio@test.it' in await sh.inner_text()
            assert await pg.inner_text('[data-sebot-stato]') == 'Le notifiche sono attive su questo dispositivo.'
            assert not await pg.locator('[data-sebot-prova]').count(), 'la prova è solo per l\'amministratore'
            await pg.click('[data-sebot-tasto]'); await pg.wait_for_timeout(800)
            assert sebot_stato()['iscrizioni'] == [] and (await pg.evaluate('window.__finto'))['tolte'] == 1
            assert await pg.inner_text('[data-sebot-stato]') == 'Le notifiche non sono attive su questo dispositivo.'
            assert await pg.inner_text('[data-sebot-tasto]') == 'Attiva le notifiche'
            await pg.click('[data-sebot-tasto]'); await pg.wait_for_timeout(1000)
            assert len(sebot_stato()['iscrizioni']) == 1 and await pg.inner_text('[data-sebot-tasto]') == 'Spegni le notifiche'
            print('  invito in Home, permesso chiesto una volta, iscrizione con la chiave di Sebot, rinnovo, spegni e riaccendi')
        await apri(pw, {'PRELOAD': '1'}, s27, '27 sebot: notifiche nell\'app')

        # 28) Sebot dall'amministratore: la prova; e i casi senza notifiche (iPhone in Safari,
        # notifiche bloccate)
        async def s28(pg):
            await pg.context.add_init_script(finto_push(standalone=False))
            await pg.reload(); await pg.wait_for_timeout(500)
            await login(pg); await pg.wait_for_timeout(1500)
            assert not await pg.locator('.sebot-invito').count(), 'nel browser niente invito: c\'è il menu'
            await pg.click('#userBtn'); await pg.click('#sebotBtn'); await pg.wait_for_timeout(800)
            await pg.click('[data-sebot-prova]'); await pg.wait_for_timeout(1000)
            esito = await pg.inner_text('[data-sebot-esito]')
            assert esito == 'Mail mandata a valerio@test.it. Nessun tuo dispositivo ha le notifiche attive.', esito
            assert sebot_stato()['prove'] == 1
            await pg.click('[data-sebot-tasto]'); await pg.wait_for_timeout(1000)
            await pg.click('[data-sebot-prova]'); await pg.wait_for_timeout(1000)
            assert 'Notifiche: 1 su 1 dispositivo.' in await pg.inner_text('[data-sebot-esito]')
            await pg.click('.sheet [data-act="close"]')
            # notifiche bloccate
            await pg.evaluate("localStorage.setItem('__f_perm', 'denied')"); await pg.reload(); await pg.wait_for_timeout(1500)
            await pg.click('#userBtn'); await pg.click('#sebotBtn'); await pg.wait_for_timeout(800)
            assert (await pg.inner_text('[data-sebot-stato]')).startswith('Le notifiche per questo sito sono bloccate.')
            assert not await pg.locator('[data-sebot-tasto]').is_visible()
            # iPhone in Safari, senza l'app
            p2 = await altro_dispositivo(pg)
            await p2.context.add_init_script(finto_push(ios=True))
            await p2.reload(); await p2.wait_for_timeout(500)
            await login(p2); await p2.wait_for_timeout(1500)
            await p2.click('#userBtn'); await p2.click('#sebotBtn'); await p2.wait_for_timeout(800)
            assert (await p2.inner_text('[data-sebot-stato]')).startswith('Sull’iPhone le notifiche arrivano solo all’app'), await p2.inner_text('[data-sebot-stato]')
            assert not await p2.locator('[data-sebot-tasto]').is_visible()
            print('  prova dell\'amministratore, notifiche bloccate, iPhone senza app')
        await apri(pw, {'PRELOAD': '1', 'ADMIN': '1'}, s28, '28 sebot: prova e casi senza notifiche')

        # 29) Sebot non ancora acceso (funzione non pubblicata, 17 non eseguito): lo dice
        async def s29(pg):
            await pg.context.add_init_script(finto_push(standalone=True))
            await pg.reload(); await pg.wait_for_timeout(500)
            await login(pg); await pg.wait_for_timeout(1500)
            await pg.click('.sebot-invito [data-sebot-attiva]'); await pg.wait_for_timeout(1200)
            t = await pg.inner_text('#notices')
            assert 'Sebot non è ancora acceso: l’amministratore deve completare l’installazione.' in t, t
            assert sebot_stato()['iscrizioni'] == []
            print('  senza la funzione: messaggio chiaro, niente iscrizione')
        await apri(pw, {'PRELOAD': '1', 'NOSEBOT': '1'}, s29, '29 sebot: non ancora acceso')

asyncio.run(main())
