import { nativeRuntimeText } from './native-runtime-text';
import { nativeScriptText } from './native-script-text';
import { nativeHelp } from './native-help';
import { preferredLanguage } from './preferences';
import type { Lang } from '../web/src/core/i18n';

// Supplemental host tools only. The primary interface uses the upstream dictionaries.
// Order: German, Spanish, French, Italian, Dutch, Chinese.
const translations: Record<string, readonly string[]> = {
    'Display & system': ['Anzeige und System', 'Pantalla y sistema', 'Affichage et système', 'Schermo e sistema', 'Weergave en systeem', '显示与系统'],
    'Main navigation': ['Hauptnavigation', 'Navegación principal', 'Navigation principale', 'Navigazione principale', 'Hoofdnavigatie', '主导航'],
    ...nativeHelp,
    ...nativeRuntimeText,
    ...nativeScriptText,
    'Native administration': ['Native Verwaltung', 'Administración nativa', 'Administration native', 'Amministrazione nativa', 'Native beheer', '本机管理'],
    'Back to monitoring': [
        'Zur Überwachung',
        'Volver a la supervisión',
        'Retour à la supervision',
        'Torna al monitoraggio',
        'Terug naar monitoring',
        '返回监控'
    ],
    '· Changes are saved on the NAS.': [
        '· Änderungen werden auf dem NAS gespeichert.',
        '· Los cambios se guardan en el NAS.',
        '· Les modifications sont enregistrées sur le NAS.',
        '· Le modifiche vengono salvate sul NAS.',
        '· Wijzigingen worden op de NAS opgeslagen.',
        '· 更改保存在 NAS 上。'
    ],
    'Connecting to NAS…': ['Verbindung zum NAS…', 'Conectando al NAS…', 'Connexion au NAS…', 'Connessione al NAS…', 'Verbinden met NAS…', '正在连接 NAS…'],
    'Reload settings': [
        'Einstellungen neu laden',
        'Recargar ajustes',
        'Recharger les paramètres',
        'Ricarica impostazioni',
        'Instellingen herladen',
        '重新加载设置'
    ],
    'Enable native fan control at boot': [
        'Native Lüftersteuerung beim Start aktivieren',
        'Activar control nativo de ventiladores al arrancar',
        'Activer le contrôle natif des ventilateurs au démarrage',
        'Abilita controllo nativo delle ventole all’avvio',
        'Native ventilatorregeling bij opstarten inschakelen',
        '启动时启用本机风扇控制'
    ],
    'Save enable setting': [
        'Aktivierung speichern',
        'Guardar activación',
        'Enregistrer l’activation',
        'Salva attivazione',
        'Inschakeling opslaan',
        '保存启用设置'
    ],
    'Start fan service': [
        'Lüfterdienst starten',
        'Iniciar servicio de ventiladores',
        'Démarrer le service des ventilateurs',
        'Avvia servizio ventole',
        'Ventilatordienst starten',
        '启动风扇服务'
    ],
    'Stop and restore firmware control': [
        'Stoppen und Firmware-Steuerung wiederherstellen',
        'Detener y restaurar el control del firmware',
        'Arrêter et rétablir le contrôle du micrologiciel',
        'Arresta e ripristina il controllo del firmware',
        'Stoppen en firmwarebesturing herstellen',
        '停止并恢复固件控制'
    ],
    'Fan profile': ['Lüfterprofil', 'Perfil de ventiladores', 'Profil des ventilateurs', 'Profilo ventole', 'Ventilatorprofiel', '风扇配置'],
    Calibration: ['Kalibrierung', 'Calibración', 'Étalonnage', 'Calibrazione', 'Kalibratie', '校准'],
    'Temperature sources': ['Temperaturquellen', 'Fuentes de temperatura', 'Sources de température', 'Sorgenti di temperatura', 'Temperatuurbronnen', '温度源'],
    'Quiet hours & jobs': [
        'Ruhezeiten und Aufgaben',
        'Horas silenciosas y tareas',
        'Heures silencieuses et tâches',
        'Orari silenziosi e attività',
        'Stille uren en taken',
        '静音时段与任务'
    ],
    Preset: ['Vorgabe', 'Preajuste', 'Préréglage', 'Preimpostazione', 'Voorinstelling', '预设'],
    'Firmware control': ['Firmware-Steuerung', 'Control del firmware', 'Contrôle du micrologiciel', 'Controllo del firmware', 'Firmwarebesturing', '固件控制'],
    'Import and export profiles': [
        'Profile importieren und exportieren',
        'Importar y exportar perfiles',
        'Importer et exporter des profils',
        'Importa ed esporta profili',
        'Profielen importeren en exporteren',
        '导入和导出配置'
    ],
    'Import fan profile': [
        'Lüfterprofil importieren',
        'Importar perfil de ventiladores',
        'Importer un profil de ventilateurs',
        'Importa profilo ventole',
        'Ventilatorprofiel importeren',
        '导入风扇配置'
    ],
    'Export saved fan profile': [
        'Gespeichertes Lüfterprofil exportieren',
        'Exportar perfil guardado',
        'Exporter le profil enregistré',
        'Esporta profilo salvato',
        'Opgeslagen profiel exporteren',
        '导出已保存的风扇配置'
    ],
    'Export draft': ['Entwurf exportieren', 'Exportar borrador', 'Exporter le brouillon', 'Esporta bozza', 'Concept exporteren', '导出草稿'],
    'Hardware settings are unchanged until you apply.': [
        'Hardware-Einstellungen ändern sich erst beim Anwenden.',
        'Los ajustes de hardware no cambian hasta aplicarlos.',
        'Les paramètres matériels restent inchangés avant application.',
        'Le impostazioni hardware restano invariate fino all’applicazione.',
        'Hardware-instellingen veranderen pas bij toepassen.',
        '应用前不会更改硬件设置。'
    ],
    'Load current profile': [
        'Aktuelles Profil laden',
        'Cargar perfil actual',
        'Charger le profil actuel',
        'Carica profilo attuale',
        'Huidig profiel laden',
        '加载当前配置'
    ],
    'Load preset': ['Vorgabe laden', 'Cargar preajuste', 'Charger le préréglage', 'Carica preimpostazione', 'Voorinstelling laden', '加载预设'],
    'Fan curves': ['Lüfterkurven', 'Curvas de ventiladores', 'Courbes des ventilateurs', 'Curve delle ventole', 'Ventilatorcurves', '风扇曲线'],
    Curve: ['Kurve', 'Curva', 'Courbe', 'Curva', 'Curve', '曲线'],
    'Load curve from profile': [
        'Kurve aus Profil laden',
        'Cargar curva del perfil',
        'Charger la courbe du profil',
        'Carica curva dal profilo',
        'Curve uit profiel laden',
        '从配置加载曲线'
    ],
    'Add point': ['Punkt hinzufügen', 'Añadir punto', 'Ajouter un point', 'Aggiungi punto', 'Punt toevoegen', '添加点'],
    'Update JSON draft': [
        'JSON-Entwurf aktualisieren',
        'Actualizar borrador JSON',
        'Actualiser le brouillon JSON',
        'Aggiorna bozza JSON',
        'JSON-concept bijwerken',
        '更新 JSON 草稿'
    ],
    'Calibration and RPM estimates': [
        'Kalibrierung und Drehzahlschätzung',
        'Calibración y estimaciones de RPM',
        'Étalonnage et estimations de régime',
        'Calibrazione e stime RPM',
        'Kalibratie en toerentalschattingen',
        '校准与转速估算'
    ],
    Fan: ['Lüfter', 'Ventilador', 'Ventilateur', 'Ventola', 'Ventilator', '风扇'],
    'Calibration status unavailable': [
        'Kalibrierungsstatus nicht verfügbar',
        'Estado de calibración no disponible',
        'État d’étalonnage indisponible',
        'Stato calibrazione non disponibile',
        'Kalibratiestatus niet beschikbaar',
        '无法获取校准状态'
    ],
    'Measure fan RPM': [
        'Lüfterdrehzahl messen',
        'Medir RPM del ventilador',
        'Mesurer le régime du ventilateur',
        'Misura RPM della ventola',
        'Ventilatortoerental meten',
        '测量风扇转速'
    ],
    'Cancel measurement': ['Messung abbrechen', 'Cancelar medición', 'Annuler la mesure', 'Annulla misurazione', 'Meting annuleren', '取消测量'],
    'Temperature sources, fine-tuning and schedules': [
        'Temperaturquellen, Feinabstimmung und Zeitpläne',
        'Fuentes de temperatura, ajustes y horarios',
        'Sources de température, réglages et horaires',
        'Sorgenti di temperatura, regolazioni e orari',
        'Temperatuurbronnen, afstelling en schema’s',
        '温度源、微调和计划'
    ],
    'Load forms from profile': [
        'Formulare aus Profil laden',
        'Cargar formularios del perfil',
        'Charger les formulaires du profil',
        'Carica moduli dal profilo',
        'Formulieren uit profiel laden',
        '从配置加载表单'
    ],
    'Profile JSON': ['Profil-JSON', 'JSON del perfil', 'JSON du profil', 'JSON del profilo', 'Profiel-JSON', '配置 JSON'],
    'No pending fan edits': [
        'Keine offenen Lüfteränderungen',
        'Sin cambios pendientes en ventiladores',
        'Aucune modification des ventilateurs en attente',
        'Nessuna modifica alle ventole in sospeso',
        'Geen openstaande ventilatorwijzigingen',
        '无待保存的风扇更改'
    ],
    'Discard fan edits': [
        'Lüfteränderungen verwerfen',
        'Descartar cambios de ventiladores',
        'Annuler les modifications des ventilateurs',
        'Scarta modifiche alle ventole',
        'Ventilatorwijzigingen verwerpen',
        '放弃风扇更改'
    ],
    'Apply previewed profile': [
        'Geprüftes Profil anwenden',
        'Aplicar perfil previsualizado',
        'Appliquer le profil prévisualisé',
        'Applica profilo visualizzato',
        'Voorvertoond profiel toepassen',
        '应用已预览的配置'
    ],
    'MQTT integration': ['MQTT-Integration', 'Integración MQTT', 'Intégration MQTT', 'Integrazione MQTT', 'MQTT-integratie', 'MQTT 集成'],
    'Enable MQTT at boot': [
        'MQTT beim Start aktivieren',
        'Activar MQTT al arrancar',
        'Activer MQTT au démarrage',
        'Abilita MQTT all’avvio',
        'MQTT bij opstarten inschakelen',
        '启动时启用 MQTT'
    ],
    'Broker host': ['Broker-Host', 'Servidor del broker', 'Hôte du courtier', 'Host del broker', 'Brokerhost', '代理服务器'],
    'Verify broker TLS': [
        'Broker-TLS prüfen',
        'Verificar TLS del broker',
        'Vérifier TLS du courtier',
        'Verifica TLS del broker',
        'Broker-TLS verifiëren',
        '验证代理 TLS'
    ],
    Username: ['Benutzername', 'Usuario', 'Nom d’utilisateur', 'Nome utente', 'Gebruikersnaam', '用户名'],
    'Clear saved password': [
        'Gespeichertes Passwort löschen',
        'Borrar contraseña guardada',
        'Effacer le mot de passe enregistré',
        'Cancella password salvata',
        'Opgeslagen wachtwoord wissen',
        '清除已保存的密码'
    ],
    'Topic name': ['Topic-Name', 'Nombre del tema', 'Nom du sujet', 'Nome del topic', 'Topicnaam', '主题名称'],
    'Publish interval (seconds)': [
        'Sendeintervall (Sekunden)',
        'Intervalo de publicación (segundos)',
        'Intervalle de publication (secondes)',
        'Intervallo pubblicazione (secondi)',
        'Publicatie-interval (seconden)',
        '发布间隔（秒）'
    ],
    'Allow remote reboot and shutdown': [
        'Fern-Neustart und Herunterfahren erlauben',
        'Permitir reinicio y apagado remotos',
        'Autoriser le redémarrage et l’arrêt à distance',
        'Consenti riavvio e arresto remoti',
        'Herstarten en afsluiten op afstand toestaan',
        '允许远程重启和关机'
    ],
    'Allow catalog-app updates': [
        'Katalog-App-Updates erlauben',
        'Permitir actualizaciones de apps del catálogo',
        'Autoriser les mises à jour des apps du catalogue',
        'Consenti aggiornamenti delle app del catalogo',
        'Catalogus-app-updates toestaan',
        '允许目录应用更新'
    ],
    'Allow custom-app image updates': [
        'Image-Updates eigener Apps erlauben',
        'Permitir actualizaciones de imágenes de apps personalizadas',
        'Autoriser les mises à jour d’images des apps personnalisées',
        'Consenti aggiornamenti immagini delle app personalizzate',
        'Image-updates van aangepaste apps toestaan',
        '允许自定义应用镜像更新'
    ],
    'Discard MQTT edits': [
        'MQTT-Änderungen verwerfen',
        'Descartar cambios MQTT',
        'Annuler les modifications MQTT',
        'Scarta modifiche MQTT',
        'MQTT-wijzigingen verwerpen',
        '放弃 MQTT 更改'
    ],
    'Save MQTT settings': [
        'MQTT-Einstellungen speichern',
        'Guardar ajustes MQTT',
        'Enregistrer les paramètres MQTT',
        'Salva impostazioni MQTT',
        'MQTT-instellingen opslaan',
        '保存 MQTT 设置'
    ],
    'Start publisher': [
        'Publisher starten',
        'Iniciar publicador',
        'Démarrer la publication',
        'Avvia pubblicazione',
        'Publicatieservice starten',
        '启动发布服务'
    ],
    'Stop publisher': [
        'Publisher stoppen',
        'Detener publicador',
        'Arrêter la publication',
        'Arresta pubblicazione',
        'Publicatieservice stoppen',
        '停止发布服务'
    ],
    'LED service and schedules': [
        'LED-Dienst und Zeitpläne',
        'Servicio LED y horarios',
        'Service LED et horaires',
        'Servizio LED e orari',
        'Led-dienst en schema’s',
        'LED 服务和计划'
    ],
    'Identify a drive bay': [
        'Laufwerksschacht identifizieren',
        'Identificar una bahía',
        'Identifier une baie',
        'Identifica un vano',
        'Schijfvak identificeren',
        '识别硬盘槽位'
    ],
    Bay: ['Schacht', 'Bahía', 'Baie', 'Vano', 'Vak', '槽位'],
    'I am looking at the NAS LEDs': [
        'Ich sehe auf die NAS-LEDs',
        'Estoy mirando los LED del NAS',
        'Je regarde les voyants du NAS',
        'Sto guardando i LED del NAS',
        'Ik kijk naar de NAS-leds',
        '我正在查看 NAS 指示灯'
    ],
    'Identify selected bay': [
        'Ausgewählten Schacht identifizieren',
        'Identificar bahía seleccionada',
        'Identifier la baie sélectionnée',
        'Identifica vano selezionato',
        'Geselecteerd vak identificeren',
        '识别所选槽位'
    ],
    'Stop identification': [
        'Identifizierung stoppen',
        'Detener identificación',
        'Arrêter l’identification',
        'Arresta identificazione',
        'Identificatie stoppen',
        '停止识别'
    ],
    'No identification test has been requested.': [
        'Kein Identifizierungstest angefordert.',
        'No se ha solicitado ninguna prueba de identificación.',
        'Aucun test d’identification demandé.',
        'Nessun test di identificazione richiesto.',
        'Geen identificatietest aangevraagd.',
        '未请求识别测试。'
    ],
    'Enable LED service at boot': [
        'LED-Dienst beim Start aktivieren',
        'Activar servicio LED al arrancar',
        'Activer le service LED au démarrage',
        'Abilita servizio LED all’avvio',
        'Led-dienst bij opstarten inschakelen',
        '启动时启用 LED 服务'
    ],
    'Graphical LED settings': [
        'Grafische LED-Einstellungen',
        'Ajustes LED gráficos',
        'Paramètres LED graphiques',
        'Impostazioni LED grafiche',
        'Grafische led-instellingen',
        '图形 LED 设置'
    ],
    'Load LED form': ['LED-Formular laden', 'Cargar formulario LED', 'Charger le formulaire LED', 'Carica modulo LED', 'Led-formulier laden', '加载 LED 表单'],
    'Upstream LED settings (JSON object of string values)': [
        'Originale LED-Einstellungen (JSON-Objekt mit Zeichenketten)',
        'Ajustes LED originales (objeto JSON de cadenas)',
        'Paramètres LED d’origine (objet JSON de chaînes)',
        'Impostazioni LED originali (oggetto JSON di stringhe)',
        'Originele led-instellingen (JSON-object met tekstwaarden)',
        '原版 LED 设置（字符串值的 JSON 对象）'
    ],
    'Saved LED settings': [
        'Gespeicherte LED-Einstellungen',
        'Ajustes LED guardados',
        'Paramètres LED enregistrés',
        'Impostazioni LED salvate',
        'Opgeslagen led-instellingen',
        '已保存的 LED 设置'
    ],
    'Unsaved LED changes': [
        'Ungespeicherte LED-Änderungen',
        'Cambios LED sin guardar',
        'Modifications LED non enregistrées',
        'Modifiche LED non salvate',
        'Niet-opgeslagen led-wijzigingen',
        '未保存的 LED 更改'
    ],
    'Discard LED edits': [
        'LED-Änderungen verwerfen',
        'Descartar cambios LED',
        'Annuler les modifications LED',
        'Scarta modifiche LED',
        'Led-wijzigingen verwerpen',
        '放弃 LED 更改'
    ],
    'Save LED settings': [
        'LED-Einstellungen speichern',
        'Guardar ajustes LED',
        'Enregistrer les paramètres LED',
        'Salva impostazioni LED',
        'Led-instellingen opslaan',
        '保存 LED 设置'
    ],
    'Start LED service': ['LED-Dienst starten', 'Iniciar servicio LED', 'Démarrer le service LED', 'Avvia servizio LED', 'Led-dienst starten', '启动 LED 服务'],
    'Stop LED service': ['LED-Dienst stoppen', 'Detener servicio LED', 'Arrêter le service LED', 'Arresta servizio LED', 'Led-dienst stoppen', '停止 LED 服务'],
    'LED backup': ['LED-Sicherung', 'Copia de seguridad LED', 'Sauvegarde LED', 'Backup LED', 'Led-back-up', 'LED 备份'],
    'Restore LED backup': [
        'LED-Sicherung wiederherstellen',
        'Restaurar copia LED',
        'Restaurer la sauvegarde LED',
        'Ripristina backup LED',
        'Led-back-up herstellen',
        '恢复 LED 备份'
    ],
    'Power button service': [
        'Power-Tastendienst',
        'Servicio del botón de encendido',
        'Service du bouton d’alimentation',
        'Servizio pulsante di alimentazione',
        'Aan-uitknopdienst',
        '电源按钮服务'
    ],
    'Read button states': [
        'Tastenzustände lesen',
        'Leer estados de botones',
        'Lire l’état des boutons',
        'Leggi stato pulsanti',
        'Knopstatus lezen',
        '读取按钮状态'
    ],
    'Enable shutdown on held power button at boot': [
        'Herunterfahren durch Gedrückthalten beim Start aktivieren',
        'Activar apagado por pulsación prolongada al arrancar',
        'Activer l’arrêt par appui prolongé au démarrage',
        'Abilita arresto con pressione prolungata all’avvio',
        'Afsluiten bij ingedrukte knop bij opstarten inschakelen',
        '启动时启用长按电源按钮关机'
    ],
    'Hold seconds': [
        'Haltedauer in Sekunden',
        'Segundos de pulsación',
        'Durée d’appui en secondes',
        'Secondi di pressione',
        'Ingedrukt houden (seconden)',
        '长按秒数'
    ],
    'Save button settings': [
        'Tasteneinstellungen speichern',
        'Guardar ajustes del botón',
        'Enregistrer les paramètres du bouton',
        'Salva impostazioni pulsante',
        'Knopinstellingen opslaan',
        '保存按钮设置'
    ],
    'Start button service': [
        'Tastendienst starten',
        'Iniciar servicio del botón',
        'Démarrer le service du bouton',
        'Avvia servizio pulsante',
        'Knopdienst starten',
        '启动按钮服务'
    ],
    'Stop button service': [
        'Tastendienst stoppen',
        'Detener servicio del botón',
        'Arrêter le service du bouton',
        'Arresta servizio pulsante',
        'Knopdienst stoppen',
        '停止按钮服务'
    ],
    'Read power recovery setting': [
        'Stromwiederkehr-Einstellung lesen',
        'Leer ajuste de recuperación eléctrica',
        'Lire le paramètre de retour du courant',
        'Leggi impostazione ritorno alimentazione',
        'Instelling voor stroomherstel lezen',
        '读取来电恢复设置'
    ],
    'When power returns': [
        'Bei Stromwiederkehr',
        'Cuando vuelve la corriente',
        'Au retour du courant',
        'Al ritorno dell’alimentazione',
        'Wanneer de stroom terugkeert',
        '来电时'
    ],
    'Apply this board setting when power returns': [
        'Diese Board-Einstellung bei Stromwiederkehr anwenden',
        'Aplicar este ajuste de la placa al volver la corriente',
        'Appliquer ce paramètre de carte au retour du courant',
        'Applica questa impostazione della scheda al ritorno dell’alimentazione',
        'Deze bordinstelling toepassen bij stroomherstel',
        '来电时应用此主板设置'
    ],
    'Save power recovery setting': [
        'Stromwiederkehr-Einstellung speichern',
        'Guardar ajuste de recuperación eléctrica',
        'Enregistrer le paramètre de retour du courant',
        'Salva impostazione ritorno alimentazione',
        'Instelling voor stroomherstel opslaan',
        '保存来电恢复设置'
    ],
    'Settings rollback': [
        'Einstellungen zurücksetzen',
        'Restaurar ajustes',
        'Restauration des paramètres',
        'Ripristino impostazioni',
        'Instellingen terugzetten',
        '设置回滚'
    ],
    Backup: ['Sicherung', 'Copia de seguridad', 'Sauvegarde', 'Backup', 'Back-up', '备份'],
    'Restore selected backup': [
        'Ausgewählte Sicherung wiederherstellen',
        'Restaurar copia seleccionada',
        'Restaurer la sauvegarde sélectionnée',
        'Ripristina backup selezionato',
        'Geselecteerde back-up herstellen',
        '恢复所选备份'
    ],
    'Skip to content': ['Zum Inhalt', 'Saltar al contenido', 'Aller au contenu', 'Vai al contenuto', 'Naar inhoud', '跳至内容']
};
const languages: Lang[] = ['de', 'es', 'fr', 'it', 'nl', 'zh'];
const dictionaries = new Map<Lang, Map<string, string>>();
export function nativeText(text: string, language: Lang = preferredLanguage()): string {
    if (language === 'en') return text;
    let dictionary = dictionaries.get(language);
    if (!dictionary) {
        dictionary = new Map();
        for (const [key, value] of Object.entries(window.UNC_I18N?.en || {})) {
            const translated = window.UNC_I18N?.[language]?.[key];
            if (translated) dictionary.set(value, translated);
        }
        for (const [value, row] of Object.entries(translations)) dictionary.set(value, row[languages.indexOf(language)] || value);
        dictionaries.set(language, dictionary);
    }
    const exact = dictionary.get(text);
    if (exact) return exact;
    if (text.includes(' · '))
        return text
            .split(' · ')
            .map(part => nativeText(part, language))
            .join(' · ');
    for (const source of Object.keys(translations)) {
        const translated = dictionary.get(source)!;
        if (!source.includes('{')) continue;
        const names: string[] = [];
        const pattern = source
            .split(/(\{\w+\})/)
            .map(part => {
                if (/^\{\w+\}$/.test(part)) {
                    names.push(part);
                    return '(.+?)';
                }
                return part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
            })
            .join('');
        const match = text.match(new RegExp('^' + pattern + '$'));
        if (match) return translated.replace(/\{\w+\}/g, key => match[names.indexOf(key) + 1] || key);
    }
    return text;
}

/** Translate fixed UI text only, never editable settings, script bodies or diagnostic data. */
export function initNativeText(): void {
    const language = preferredLanguage();
    if (language === 'en') return;
    const attributes = ['aria-label', 'title', 'placeholder', 'aria-valuetext'];
    const excluded = 'textarea,input,pre,code,script,style,[data-native-raw]';
    const translate = (root: Node) => {
        if (root instanceof Element) {
            for (const element of [root, ...root.querySelectorAll('[aria-label],[title],[placeholder],[aria-valuetext]')]) {
                if (element.closest('[data-native-raw],pre,code')) continue;
                for (const attribute of attributes) {
                    const value = element.getAttribute(attribute);
                    if (value) {
                        const translated = nativeText(value, language);
                        if (translated !== value) element.setAttribute(attribute, translated);
                    }
                }
            }
            if (root.closest(excluded)) return;
        }
        const visit = (node: Node) => {
            if (node.nodeType !== Node.TEXT_NODE || node.parentElement?.closest(excluded)) return;
            const original = node.textContent || '';
            const value = original.trim().replace(/\s+/g, ' ');
            const translated = nativeText(value, language);
            if (translated !== value) node.textContent = original.replace(original.trim(), translated);
        };
        visit(root);
        const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
        while (walker.nextNode()) visit(walker.currentNode);
    };
    translate(document.body);
    const observer = new MutationObserver(records => {
        for (const record of records) {
            if (record.type === 'characterData' || record.type === 'attributes') translate(record.target);
            else for (const node of record.addedNodes) translate(node);
        }
    });
    observer.observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: attributes });
}
