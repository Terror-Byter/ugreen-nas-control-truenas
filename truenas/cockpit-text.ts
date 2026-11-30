import type { Lang } from '../web/src/core/i18n';

// Keep upstream translations. Override only facts that differ on the host OS.
const host = {
    en: [
        'Use browser setting',
        'Follows the browser colour scheme.',
        'ZFS scrub / resilver',
        'Raise case fan speed during ZFS pool scrubs and resilvers.',
        'TrueNAS alerts',
        'The power LED signals active TrueNAS alerts. It returns to normal when the alerts clear.',
        'Disks breathe in this colour while their ZFS pool is being scrubbed or resilvered.',
        'The power LED signals a safe shutdown or reboot until the system stops.',
        'Native services, scripts and backups',
        'Cancel measurement',
        'Firmware controls the fans. This page reports their actual speed.',
        'Please look at the NAS LEDs before starting this test. Ready?',
        'No native device access has been requested.'
    ],
    de: [
        'Browsereinstellung verwenden',
        'Folgt dem Farbschema des Browsers.',
        'ZFS-Scrub / Resilver',
        'Gehäuselüfter während ZFS-Scrubs und Resilvern beschleunigen.',
        'TrueNAS-Meldungen',
        'Die Power-LED zeigt aktive TrueNAS-Meldungen. Sie kehrt zum Normalzustand zurück, sobald die Meldungen behoben sind.',
        'Laufwerke pulsieren in dieser Farbe während eines ZFS-Scrubs oder Resilvers.',
        'Die Power-LED zeigt sicheres Herunterfahren oder Neustarten bis zum Systemstopp.',
        'Native Dienste, Skripte und Sicherungen',
        'Messung abbrechen',
        'Die Firmware steuert die Lüfter. Diese Seite zeigt ihre tatsächliche Drehzahl.',
        'Bitte vor dem Test auf die NAS-LEDs schauen. Bereit?',
        'Es wurde kein nativer Gerätezugriff angefordert.'
    ],
    es: [
        'Usar el ajuste del navegador',
        'Sigue el esquema de colores del navegador.',
        'Scrub / resilver de ZFS',
        'Aumenta la velocidad de los ventiladores durante un scrub o resilver de ZFS.',
        'Alertas de TrueNAS',
        'El LED de encendido indica alertas activas de TrueNAS. Vuelve al estado normal cuando se resuelven.',
        'Los discos pulsan con este color durante un scrub o resilver de su pool ZFS.',
        'El LED de encendido indica un apagado o reinicio seguro hasta que el sistema se detiene.',
        'Servicios nativos, scripts y copias de seguridad',
        'Cancelar medición',
        'El firmware controla los ventiladores. Esta página muestra su velocidad real.',
        'Mira los LED del NAS antes de iniciar la prueba. ¿Listo?',
        'No se ha solicitado acceso nativo al dispositivo.'
    ],
    fr: [
        'Suivre le navigateur',
        'Suit le thème de couleurs du navigateur.',
        'Scrub / resilver ZFS',
        'Accélérer les ventilateurs du boîtier pendant les scrubs et resilvers ZFS.',
        'Alertes TrueNAS',
        'Le voyant d’alimentation signale les alertes TrueNAS actives. Il revient à la normale lorsque les alertes disparaissent.',
        'Les disques pulsent dans cette couleur pendant un scrub ou resilver de leur pool ZFS.',
        'Le voyant d’alimentation signale un arrêt ou redémarrage sûr jusqu’à l’arrêt du système.',
        'Services natifs, scripts et sauvegardes',
        'Annuler la mesure',
        'Le micrologiciel contrôle les ventilateurs. Cette page affiche leur vitesse réelle.',
        'Regardez les voyants du NAS avant de lancer le test. Prêt ?',
        'Aucun accès natif au périphérique n’a été demandé.'
    ],
    it: [
        'Usa impostazione del browser',
        'Segue lo schema di colori del browser.',
        'Scrub / resilver ZFS',
        'Aumenta la velocità delle ventole durante scrub e resilver ZFS.',
        'Avvisi TrueNAS',
        'Il LED di alimentazione segnala gli avvisi TrueNAS attivi. Torna normale quando gli avvisi si risolvono.',
        'I dischi pulsano con questo colore durante scrub o resilver del pool ZFS.',
        'Il LED di alimentazione segnala lo spegnimento o riavvio sicuro fino all’arresto del sistema.',
        'Servizi nativi, script e backup',
        'Annulla misurazione',
        'Il firmware controlla le ventole. Questa pagina mostra la velocità effettiva.',
        'Guarda i LED del NAS prima di avviare il test. Pronto?',
        'Non è stato richiesto accesso nativo al dispositivo.'
    ],
    nl: [
        'Browserinstelling gebruiken',
        'Volgt het kleurenschema van de browser.',
        'ZFS-scrub / resilver',
        'Verhoog de kastventilatorsnelheid tijdens ZFS-scrubs en resilvers.',
        'TrueNAS-meldingen',
        'De aan-uitled toont actieve TrueNAS-meldingen. De normale toestand keert terug zodra de meldingen zijn opgelost.',
        'Schijven pulseren in deze kleur tijdens een scrub of resilver van hun ZFS-pool.',
        'De aan-uitled toont veilig afsluiten of herstarten totdat het systeem stopt.',
        'Native diensten, scripts en back-ups',
        'Meting annuleren',
        'De firmware bestuurt de ventilatoren. Deze pagina toont hun werkelijke snelheid.',
        'Kijk naar de NAS-leds voordat je de test start. Klaar?',
        'Er is geen native apparaattoegang aangevraagd.'
    ],
    zh: [
        '使用浏览器设置',
        '跟随浏览器的配色方案。',
        'ZFS 校验 / 重建',
        '在 ZFS 池校验或重建期间提高机箱风扇转速。',
        'TrueNAS 警报',
        '电源指示灯显示当前的 TrueNAS 警报，警报解除后恢复正常。',
        'ZFS 池校验或重建期间，磁盘指示灯以此颜色呼吸闪烁。',
        '电源指示灯显示安全关机或重启状态，直到系统停止。',
        '本机服务、脚本和备份',
        '取消测量',
        '固件控制风扇。本页显示实际转速。',
        '开始测试前，请看着 NAS 指示灯。准备好了吗？',
        '尚未请求本机设备访问。'
    ]
} satisfies Record<Lang, readonly string[]>;
const alerts = {
    en: ['No active alerts.', '{n} active alert(s) – the power LED blinks.'],
    de: ['Keine aktiven Meldungen.', '{n} aktive Meldung(en) – die Power-LED blinkt.'],
    es: ['No hay alertas activas.', '{n} alerta(s) activa(s) – el LED de encendido parpadea.'],
    fr: ['Aucune alerte active.', '{n} alerte(s) active(s) – le voyant d’alimentation clignote.'],
    it: ['Nessun avviso attivo.', '{n} avviso/i attivo/i – il LED di alimentazione lampeggia.'],
    nl: ['Geen actieve meldingen.', '{n} actieve melding(en) – de aan-uitled knippert.'],
    zh: ['没有当前警报。', '{n} 条当前警报 – 电源指示灯闪烁。']
} satisfies Record<Lang, readonly string[]>;
const nativeCopy = {
    en: [
        'Update catalog apps',
        'Installs available TrueNAS catalog app updates.',
        'Stored in the native settings dataset and never shown again. Empty keeps the saved password.',
        'The publisher is not running. Check the native MQTT service log.',
        'None selected: all detected drives. Spun-down drives are skipped.',
        'Passive history is kept in memory and starts again after a NAS reboot.',
        'Holding the power button requests a clean TrueNAS shutdown. A short press does nothing.',
        'Enable shutdown when the power button is held for {s} s?'
    ],
    de: [
        'Katalog-Apps aktualisieren',
        'Installiert verfügbare TrueNAS-Katalog-App-Updates.',
        'Im nativen Einstellungs-Dataset gespeichert und nicht erneut angezeigt. Leer behält das gespeicherte Passwort.',
        'Der Publisher läuft nicht. Prüfe das Protokoll des nativen MQTT-Dienstes.',
        'Keine Auswahl: alle erkannten Laufwerke. Schlafende Laufwerke werden übersprungen.',
        'Passiver Verlauf bleibt im Arbeitsspeicher und beginnt nach einem NAS-Neustart erneut.',
        'Gedrückthalten fordert ein sauberes Herunterfahren von TrueNAS an. Kurzes Drücken bewirkt nichts.',
        'Herunterfahren nach {s} s Gedrückthalten aktivieren?'
    ],
    es: [
        'Actualizar apps del catálogo',
        'Instala las actualizaciones disponibles de apps del catálogo de TrueNAS.',
        'Se guarda en el dataset de ajustes nativos y no vuelve a mostrarse. Vacío conserva la contraseña guardada.',
        'El publicador no está en marcha. Consulta el registro del servicio MQTT nativo.',
        'Sin selección: todas las unidades detectadas. Se omiten las unidades en reposo.',
        'El historial pasivo se conserva en memoria y se reinicia al reiniciar el NAS.',
        'Mantener el botón pulsado solicita un apagado seguro de TrueNAS. Una pulsación corta no hace nada.',
        '¿Activar el apagado al mantener pulsado el botón durante {s} s?'
    ],
    fr: [
        'Mettre à jour les apps du catalogue',
        'Installe les mises à jour disponibles des apps du catalogue TrueNAS.',
        'Stocké dans le dataset des paramètres natifs et jamais réaffiché. Vide conserve le mot de passe enregistré.',
        'Le service de publication est arrêté. Consultez le journal du service MQTT natif.',
        'Aucune sélection : tous les disques détectés. Les disques en veille sont ignorés.',
        'L’historique passif est conservé en mémoire et reprend à zéro après un redémarrage du NAS.',
        'Maintenir le bouton demande un arrêt propre de TrueNAS. Un appui bref ne fait rien.',
        'Activer l’arrêt lorsque le bouton est maintenu pendant {s} s ?'
    ],
    it: [
        'Aggiorna le app del catalogo',
        'Installa gli aggiornamenti disponibili delle app del catalogo TrueNAS.',
        'Memorizzata nel dataset delle impostazioni native e mai più visualizzata. Vuoto mantiene la password salvata.',
        'Il servizio di pubblicazione è fermo. Controlla il registro del servizio MQTT nativo.',
        'Nessuna selezione: tutte le unità rilevate. Le unità in standby vengono ignorate.',
        'La cronologia passiva è conservata in memoria e ricomincia dopo il riavvio del NAS.',
        'Tenere premuto il pulsante richiede un arresto sicuro di TrueNAS. Una pressione breve non fa nulla.',
        'Attivare l’arresto tenendo premuto il pulsante per {s} s?'
    ],
    nl: [
        'Catalogus-apps bijwerken',
        'Installeert beschikbare updates voor TrueNAS-catalogus-apps.',
        'Opgeslagen in de native instellingendataset en nooit opnieuw getoond. Leeg behoudt het opgeslagen wachtwoord.',
        'De publicatieservice draait niet. Bekijk het logboek van de native MQTT-dienst.',
        'Niets geselecteerd: alle gedetecteerde schijven. Slapende schijven worden overgeslagen.',
        'Passieve geschiedenis blijft in het geheugen en begint opnieuw na een NAS-herstart.',
        'De knop ingedrukt houden vraagt om veilig afsluiten van TrueNAS. Kort indrukken doet niets.',
        'Afsluiten inschakelen wanneer de knop {s} s ingedrukt blijft?'
    ],
    zh: [
        '更新目录应用',
        '安装可用的 TrueNAS 目录应用更新。',
        '保存在本机设置数据集中，不会再次显示。留空保留已保存的密码。',
        '发布服务未运行。请查看本机 MQTT 服务日志。',
        '未选择：所有已检测到的磁盘。跳过休眠磁盘。',
        '被动历史记录保存在内存中，NAS 重启后重新开始。',
        '长按电源按钮请求 TrueNAS 安全关机。短按无操作。',
        '启用长按电源按钮 {s} 秒后关机？'
    ]
} satisfies Record<Lang, readonly string[]>;
const nativeKeys = [
    'mqtt.control_updates',
    'mqtt.control_updates_hint',
    'mqtt.pass_hint',
    'mqtt.not_running',
    'inputs.drives_hint',
    'hist.note',
    'panel.power_hint',
    'panel.power_confirm'
];
const watchdogCopy = {
    en: [
        'Not armed',
        'If you enabled the watchdog in BIOS, reboot the NAS normally from TrueNAS, then recheck this card. Stopping the fan service can disarm the timer; restarting the service does not re-arm it. This status does not show the BIOS setting.',
        'Armed: the fan service reports feeding the timer',
        'While the timer is armed, killing the fan service abruptly can cause a reset. Use an orderly shutdown or restart of the NAS.'
    ],
    de: ['Nicht aktiviert', 'Wenn der Watchdog im BIOS aktiviert ist, starten Sie das NAS über TrueNAS regulär neu und prüfen Sie diese Anzeige erneut. Das Stoppen des Lüfterdienstes kann den Timer deaktivieren. Ein Neustart des Dienstes aktiviert ihn nicht wieder. Diese Anzeige zeigt nicht die BIOS-Einstellung.', 'Aktiviert: Der Lüfterdienst meldet, dass er den Timer zurücksetzt', 'Bei aktivem Timer kann ein abruptes Beenden des Lüfterdienstes einen Reset auslösen. Fahren Sie das NAS ordnungsgemäß herunter oder starten Sie es regulär neu.'],
    es: ['No armado', 'Si activaste el watchdog en la BIOS, reinicia el NAS normalmente desde TrueNAS y vuelve a comprobar este estado. Detener el servicio de ventiladores puede desarmar el temporizador; reiniciar el servicio no lo rearma. Este estado no muestra el ajuste de la BIOS.', 'Armado: el servicio de ventiladores indica que vuelve a cargar el temporizador', 'Si el temporizador está armado, detener de golpe el servicio de ventiladores puede reiniciar el NAS. Apaga o reinicia el NAS de forma normal.'],
    fr: ['Non armé', 'Si le watchdog est activé dans le BIOS, redémarrez normalement le NAS depuis TrueNAS, puis vérifiez de nouveau cet état. Arrêter le service des ventilateurs peut désarmer le minuteur ; redémarrer le service ne le réarme pas. Cet état ne reflète pas le réglage du BIOS.', 'Armé : le service des ventilateurs indique qu’il recharge le minuteur', 'Quand le minuteur est armé, arrêter brutalement le service des ventilateurs peut provoquer une réinitialisation. Arrêtez ou redémarrez le NAS normalement.'],
    it: ['Non armato', 'Se il watchdog è abilitato nel BIOS, riavvia normalmente il NAS da TrueNAS e ricontrolla questo stato. Arrestare il servizio delle ventole può disarmare il timer; riavviare il servizio non lo riarma. Questo stato non mostra l’impostazione del BIOS.', 'Armato: il servizio delle ventole segnala che ricarica il timer', 'Con il timer armato, interrompere bruscamente il servizio delle ventole può causare un reset. Spegni o riavvia il NAS normalmente.'],
    nl: ['Niet actief', 'Als de watchdog in het BIOS is ingeschakeld, herstart de NAS normaal via TrueNAS en controleer deze status opnieuw. Stoppen van de ventilatordienst kan de timer uitschakelen; herstarten van de dienst schakelt hem niet weer in. Deze status toont de BIOS-instelling niet.', 'Actief: de ventilatordienst meldt dat hij de timer opnieuw laadt', 'Als de timer actief is, kan abrupt stoppen van de ventilatordienst een reset veroorzaken. Sluit de NAS normaal af of start hem normaal opnieuw op.'],
    zh: ['计时器未启动', '如果 BIOS 已启用看门狗，请从 TrueNAS 正常重启 NAS，然后重新检查此状态。停止风扇服务可能会关闭计时器，重启该服务不会重新启动计时器。这里显示的不是 BIOS 设置。', '计时器已启动：风扇服务报告正在喂狗', '计时器运行时，强行终止风扇服务可能导致 NAS 重置。请正常关闭或重启 NAS。']
} satisfies Record<Lang, readonly [string, string, string, string]>;
const standbyUnavailable: Record<Lang, string> = {
    en: 'Standby state unavailable',
    de: 'Standby-Status nicht verfügbar',
    es: 'Estado de reposo no disponible',
    fr: 'État de veille indisponible',
    it: 'Stato di standby non disponibile',
    nl: 'Stand-bystatus niet beschikbaar',
    zh: '待机状态不可用'
};
const aboutMaintainers: Record<Lang, readonly [string, string]> = {
    en: ['TrueNAS port maintainers', 'Original project maintainers'],
    de: ['Maintainer der TrueNAS-Portierung', 'Maintainer des Originalprojekts'],
    es: ['Responsables del port a TrueNAS', 'Responsables del proyecto original'],
    fr: ['Mainteneurs du port TrueNAS', 'Mainteneurs du projet original'],
    it: ['Responsabili del port TrueNAS', 'Responsabili del progetto originale'],
    nl: ['Onderhouders van de TrueNAS-port', 'Onderhouders van het oorspronkelijke project'],
    zh: ['TrueNAS 移植维护者', '原项目维护者']
};
export function hostText(index: number): string {
    return host[(window.UGREEN_NAS_LANG || 'en') as Lang]?.[index] || host.en[index] || '';
}
export function adaptHostTranslations(): void {
    for (const lang of Object.keys(host) as Lang[]) {
        const text = host[lang];
        const nas = window.UNC_I18N?.[lang];
        const led = window.ULC_I18N?.[lang];
        for (const table of [nas, led]) if (table) for (const [key, value] of Object.entries(table)) table[key] = value.replaceAll('Unraid', 'TrueNAS');
        if (nas) for (const [i, key] of nativeKeys.entries()) nas[key] = nativeCopy[lang][i]!;
        if (nas)
            Object.assign(nas, {
                'about.maintainers': aboutMaintainers[lang][0],
                'about.upstream_maintainers': aboutMaintainers[lang][1],
                'watchdog.state.off': watchdogCopy[lang][0],
                'watchdog.hint_rearm': watchdogCopy[lang][1],
                'watchdog.state.armed': watchdogCopy[lang][2],
                'watchdog.hint_kill': watchdogCopy[lang][3],
                'language.auto': text[0],
                'theme.auto': text[0],
                'theme.hint': text[1],
                'schedule.parity': text[2],
                'schedule.jobs_intro': text[3],
                'schedule.live_job.pool_scan': text[2],
                'mode.hint_bios': text[10],
                'ledfacts.probe_unprobed': text[12]
            });
        if (led) for (const key of ['identify.title', 'identify.started']) if (led[key]) led[key] = led[key].replaceAll('30', '15');
        if (led)
            Object.assign(led, {
                'bays.standby_unavailable': standbyUnavailable[lang],
                'alerts.title': text[4],
                'alerts.intro': text[5],
                'alerts.state_none': alerts[lang][0],
                'alerts.state_active': alerts[lang][1],
                'shutdown.enable_hint': text[7],
                'display.sync_hint': text[6],
                'shutdown.intro': text[7],
                'sync.pool_scan': text[2]
            });
    }
}
