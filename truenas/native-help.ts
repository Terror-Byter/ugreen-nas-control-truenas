// Native maintenance explanations. Language order matches native-text.ts.
export const nativeHelp: Record<string, readonly string[]> = {
    'Save a profile before starting control. Use BIOS mode to keep firmware control, or preview a fan profile before applying it.': [
        'Speichere vor dem Start der Steuerung ein Profil. BIOS-Modus behält die Firmware-Steuerung bei. Prüfe ein Lüfterprofil vor dem Anwenden in der Vorschau.',
        'Guarda un perfil antes de iniciar el control. El modo BIOS mantiene el control del firmware. Previsualiza el perfil antes de aplicarlo.',
        'Enregistrez un profil avant de démarrer le contrôle. Le mode BIOS conserve le contrôle du micrologiciel. Prévisualisez le profil avant de l’appliquer.',
        'Salva un profilo prima di avviare il controllo. La modalità BIOS mantiene il controllo del firmware. Visualizza l’anteprima prima di applicare un profilo.',
        'Sla een profiel op voordat je de regeling start. BIOS-modus behoudt firmwarebesturing. Bekijk een profiel voordat je het toepast.',
        '启动控制前请保存配置。BIOS 模式保留固件控制；应用风扇配置前请先预览。'
    ],
    'Choose a preset or edit the saved profile below. Preview changes, then Apply to save them. A running fan service uses the updated profile on its next tick.':
        [
            'Wähle eine Vorgabe oder bearbeite das gespeicherte Profil. Prüfe die Vorschau und wähle dann Anwenden. Ein laufender Lüfterdienst übernimmt das Profil im nächsten Zyklus.',
            'Elige un preajuste o edita el perfil guardado. Previsualiza los cambios y aplícalos para guardarlos. El servicio activo usa el perfil en el siguiente ciclo.',
            'Choisissez un préréglage ou modifiez le profil enregistré. Prévisualisez puis appliquez pour enregistrer. Le service actif utilise le profil au cycle suivant.',
            'Scegli una preimpostazione o modifica il profilo salvato. Visualizza l’anteprima e applica per salvare. Il servizio attivo usa il profilo al ciclo successivo.',
            'Kies een voorinstelling of bewerk het opgeslagen profiel. Bekijk de wijzigingen en pas ze toe om op te slaan. De actieve dienst gebruikt het profiel bij de volgende cyclus.',
            '选择预设或编辑已保存的配置。先预览，再应用以保存。运行中的风扇服务将在下一周期使用更新后的配置。'
        ],
    'Import native JSON, FanCtrlPlus/Plus2, Dynamix Auto Fan or IT-Kuny settings as a draft. Review conversion warnings, then preview and apply to save on the NAS.':
        [
            'Importiere natives JSON, FanCtrlPlus/Plus2-, Dynamix-Auto-Fan- oder IT-Kuny-Einstellungen als Entwurf. Prüfe Konvertierungswarnungen, Vorschau und Anwendung zum Speichern auf dem NAS.',
            'Importa JSON nativo o ajustes de FanCtrlPlus/Plus2, Dynamix Auto Fan o IT-Kuny como borrador. Revisa las advertencias de conversión, previsualiza y aplica para guardar en el NAS.',
            'Importez du JSON natif ou des paramètres FanCtrlPlus/Plus2, Dynamix Auto Fan ou IT-Kuny comme brouillon. Vérifiez les avertissements, prévisualisez et appliquez pour enregistrer sur le NAS.',
            'Importa JSON nativo o impostazioni FanCtrlPlus/Plus2, Dynamix Auto Fan o IT-Kuny come bozza. Controlla gli avvisi di conversione, visualizza l’anteprima e applica per salvare sul NAS.',
            'Importeer native JSON of FanCtrlPlus/Plus2-, Dynamix Auto Fan- of IT-Kuny-instellingen als concept. Controleer conversiewaarschuwingen, bekijk het voorbeeld en pas toe om op de NAS op te slaan.',
            '将本机 JSON、FanCtrlPlus/Plus2、Dynamix Auto Fan 或 IT-Kuny 设置导入为草稿。查看转换警告，然后预览并应用以保存到 NAS。'
        ],
    'Drag curve points or use their arrow keys; the numeric fields remain available. Edits to CPU and case curves are kept when switching between them. Firmware limits and safety rules still apply.':
        [
            'Ziehe Kurvenpunkte oder nutze die Pfeiltasten; Zahlenfelder bleiben verfügbar. Beim Wechsel zwischen CPU- und Gehäusekurven bleiben Änderungen erhalten. Firmware-Grenzen und Sicherheitsregeln gelten weiterhin.',
            'Arrastra puntos o usa las flechas; los campos numéricos siguen disponibles. Los cambios se conservan al alternar curvas de CPU y caja. Siguen vigentes los límites del firmware y las reglas de seguridad.',
            'Déplacez les points ou utilisez les flèches ; les champs numériques restent disponibles. Les modifications sont conservées entre les courbes CPU et boîtier. Les limites du micrologiciel et règles de sécurité restent applicables.',
            'Trascina i punti o usa le frecce; i campi numerici restano disponibili. Le modifiche si conservano passando tra curve CPU e case. Restano validi limiti del firmware e regole di sicurezza.',
            'Sleep curvepunten of gebruik de pijltjestoetsen; numerieke velden blijven beschikbaar. Wijzigingen blijven behouden bij wisselen tussen CPU- en kastcurves. Firmwaregrenzen en veiligheidsregels blijven gelden.',
            '拖动曲线点或使用方向键，也可使用数值字段。在 CPU 和机箱曲线之间切换时会保留更改。固件限制和安全规则仍然适用。'
        ],
    'Saved measurements support the RPM axis and estimates. Measure each fan at fixed speeds to update these estimates. Fans will audibly change speed for about four minutes. The saved curves pause during measurement and resume afterward. Stopping the fan service restores firmware control. Enable and start the fan service first; save or discard draft settings before starting.':
        [
            'Gespeicherte Messungen liefern Drehzahlachse und Schätzwerte. Die Messung prüft feste Drehzahlen; Lüfter ändern etwa vier Minuten hörbar ihre Geschwindigkeit. Gespeicherte Kurven pausieren und laufen danach weiter. Stoppen stellt die Firmware-Steuerung wieder her. Aktiviere und starte zuerst den Lüfterdienst; speichere oder verwerfe vorher Entwürfe.',
            'Las mediciones guardadas sustentan el eje RPM y las estimaciones. La medición prueba velocidades fijas; los ventiladores cambian de sonido durante unos cuatro minutos. Las curvas guardadas se pausan y luego se reanudan. Detener el servicio restaura el control del firmware. Activa e inicia primero el servicio y guarda o descarta los borradores.',
            'Les mesures enregistrées servent à l’axe RPM et aux estimations. La mesure teste des vitesses fixes ; le bruit varie pendant environ quatre minutes. Les courbes enregistrées sont suspendues puis reprennent. Arrêter le service rétablit le contrôle du micrologiciel. Activez et démarrez d’abord le service, puis enregistrez ou annulez les brouillons.',
            'Le misure salvate supportano asse RPM e stime. La misura prova velocità fisse; il rumore delle ventole cambia per circa quattro minuti. Le curve salvate si sospendono e poi riprendono. Arrestare il servizio ripristina il controllo del firmware. Prima abilita e avvia il servizio, quindi salva o scarta le bozze.',
            'Opgeslagen metingen ondersteunen de toerentalas en schattingen. De meting test vaste snelheden; ventilatoren veranderen ongeveer vier minuten hoorbaar van snelheid. Opgeslagen curves pauzeren en hervatten daarna. Stoppen herstelt firmwarebesturing. Schakel de dienst eerst in en start hem; sla concepten op of verwerp ze voordat je meet.',
            '已保存的测量用于转速轴和估算。以固定速度测量各风扇可更新估算。约四分钟内会听到风扇转速变化。测量时暂停已保存的曲线，完成后恢复。停止风扇服务会恢复固件控制。请先启用并启动服务，并在测量前保存或放弃草稿。'
        ],
    'Choose temperature sources, tune the fan response, and set quiet hours. Pool activity rules can raise case fan speeds during ZFS scrub or resilver. Preview reviews all your fan changes together.':
        [
            'Wähle Temperaturquellen, Lüfterreaktion und Ruhezeiten. Pool-Regeln können Gehäuselüfter bei ZFS-Scrub oder Resilver beschleunigen. Die Vorschau zeigt alle Lüfteränderungen gemeinsam.',
            'Elige fuentes de temperatura, ajusta la respuesta y configura horas silenciosas. Las reglas del pool pueden acelerar los ventiladores durante scrub o resilver ZFS. La vista previa reúne todos los cambios.',
            'Choisissez les sources de température, la réponse et les heures silencieuses. Les règles du pool peuvent accélérer les ventilateurs pendant un scrub ou resilver ZFS. L’aperçu regroupe toutes les modifications.',
            'Scegli sorgenti di temperatura, risposta e orari silenziosi. Le regole del pool possono accelerare le ventole durante scrub o resilver ZFS. L’anteprima riunisce tutte le modifiche.',
            'Kies temperatuurbronnen, ventilatorreactie en stille uren. Poolregels kunnen kastventilatoren versnellen tijdens ZFS-scrub of resilver. Het voorbeeld toont alle wijzigingen samen.',
            '选择温度源、调整风扇响应并设置静音时段。池活动规则可在 ZFS 校验或重建期间提高机箱风扇转速。预览会汇总所有风扇更改。'
        ],
    'Save, then stop and start an existing publisher to apply connection or permission changes.': [
        'Speichere und starte den bestehenden Publisher neu, um Verbindungs- oder Berechtigungsänderungen zu übernehmen.',
        'Guarda, detén e inicia el publicador existente para aplicar cambios de conexión o permisos.',
        'Enregistrez, arrêtez puis démarrez le service existant pour appliquer les changements de connexion ou d’autorisations.',
        'Salva, arresta e riavvia il servizio esistente per applicare modifiche a connessione o permessi.',
        'Sla op, stop en start de bestaande publicatieservice om verbindings- of machtigingswijzigingen toe te passen.',
        '保存后停止并重新启动现有发布服务，以应用连接或权限更改。'
    ],
    'Tests the draft without saving or starting the publisher. A saved password is reused only for the same host, port, TLS setting and username.': [
        'Testet den Entwurf ohne Speichern oder Starten des Publishers. Das gespeicherte Passwort wird nur bei gleichem Host, Port, TLS und Benutzernamen verwendet.',
        'Prueba el borrador sin guardar ni iniciar el publicador. Solo reutiliza la contraseña guardada si coinciden host, puerto, TLS y usuario.',
        'Teste le brouillon sans enregistrer ni démarrer le service. Le mot de passe enregistré est réutilisé uniquement pour les mêmes hôte, port, TLS et utilisateur.',
        'Prova la bozza senza salvare né avviare il servizio. Riutilizza la password salvata solo con host, porta, TLS e utente identici.',
        'Test het concept zonder opslaan of starten. Het opgeslagen wachtwoord wordt alleen hergebruikt bij dezelfde host, poort, TLS-instelling en gebruikersnaam.',
        '测试草稿，不保存或启动发布服务。仅在主机、端口、TLS 设置和用户名相同时复用已保存的密码。'
    ],
    'While the LED service is running, blink one bay white for 15 seconds, then restore its previous appearance. This does not assign a disk to the bay.': [
        'Bei laufendem LED-Dienst blinkt ein Schacht 15 Sekunden weiß und kehrt dann zum vorherigen Zustand zurück. Dies ordnet dem Schacht kein Laufwerk zu.',
        'Con el servicio LED activo, una bahía parpadea en blanco 15 segundos y luego recupera su aspecto. No asigna ningún disco a la bahía.',
        'Avec le service LED actif, une baie clignote en blanc pendant 15 secondes puis retrouve son apparence. Aucun disque n’est affecté à la baie.',
        'Con il servizio LED attivo, un vano lampeggia bianco per 15 secondi e poi ripristina l’aspetto precedente. Non assegna un disco al vano.',
        'Met de led-dienst actief knippert één vak 15 seconden wit en krijgt daarna zijn vorige uiterlijk terug. Dit wijst geen schijf aan het vak toe.',
        'LED 服务运行时，让一个槽位白色闪烁 15 秒，然后恢复原状。这不会为槽位分配磁盘。'
    ],
    'Set colors, effects, activity indicators and night schedules. Stopping the service restores your saved manual LED settings.': [
        'Stelle Farben, Effekte, Aktivitätsanzeigen und Nachtzeiten ein. Stoppen stellt die gespeicherten manuellen LED-Einstellungen wieder her.',
        'Configura colores, efectos, actividad y horarios nocturnos. Detener el servicio restaura los ajustes LED manuales guardados.',
        'Réglez couleurs, effets, activité et horaires de nuit. Arrêter le service rétablit les paramètres LED manuels enregistrés.',
        'Imposta colori, effetti, attività e orari notturni. Arrestare il servizio ripristina le impostazioni LED manuali salvate.',
        'Stel kleuren, effecten, activiteit en nachtschema’s in. Stoppen herstelt de opgeslagen handmatige led-instellingen.',
        '设置颜色、效果、活动指示和夜间计划。停止服务会恢复已保存的手动 LED 设置。'
    ],
    'Color pickers, brightness sliders, effects, status behavior and night schedules. Save applies edited fields directly; advanced settings remain intact. Standby settings are retained but native standby detection is still unverified.':
        [
            'Farbwahl, Helligkeit, Effekte, Status und Nachtzeiten. Speichern übernimmt geänderte Felder direkt; erweiterte Einstellungen bleiben erhalten. Standby-Einstellungen bleiben erhalten, die native Erkennung ist noch ungeprüft.',
            'Colores, brillo, efectos, estado y horarios nocturnos. Guardar aplica los campos editados; conserva los ajustes avanzados. Conserva los ajustes de reposo, aunque la detección nativa aún no está verificada.',
            'Couleurs, luminosité, effets, état et horaires de nuit. Enregistrer applique les champs modifiés et conserve les paramètres avancés. Les paramètres de veille sont conservés, mais la détection native reste à vérifier.',
            'Colori, luminosità, effetti, stato e orari notturni. Salvare applica i campi modificati e conserva le impostazioni avanzate. Le impostazioni standby sono conservate, ma il rilevamento nativo non è ancora verificato.',
            'Kleuren, helderheid, effecten, status en nachtschema’s. Opslaan past gewijzigde velden direct toe en behoudt geavanceerde instellingen. Standby-instellingen blijven behouden, maar native detectie is nog niet geverifieerd.',
            '调色器、亮度滑块、效果、状态行为和夜间计划。保存直接应用已编辑字段，保留高级设置。待机设置会保留，但本机待机检测仍未验证。'
        ],
    'Browser-only draft appearance. Status mode and night schedules may override individual LEDs on the NAS.': [
        'Entwurfsansicht nur im Browser. Statusmodus und Nachtzeiten können einzelne LEDs am NAS überschreiben.',
        'Aspecto del borrador solo en el navegador. El modo de estado y los horarios nocturnos pueden anular LED individuales del NAS.',
        'Aperçu du brouillon dans le navigateur uniquement. Le mode état et les horaires de nuit peuvent remplacer certains réglages LED du NAS.',
        'Anteprima della bozza solo nel browser. Modalità stato e orari notturni possono sovrascrivere singoli LED sul NAS.',
        'Conceptweergave alleen in de browser. Statusmodus en nachtschema’s kunnen afzonderlijke NAS-leds overschrijven.',
        '仅在浏览器中显示草稿外观。状态模式和夜间计划可能覆盖 NAS 上个别 LED 的设置。'
    ],
    'Status mode follows pool health, activity and alerts. Empty SATA bays remain off.': [
        'Statusmodus folgt Pool-Zustand, Aktivität und Meldungen. Leere SATA-Schächte bleiben aus.',
        'El modo de estado sigue la salud del pool, actividad y alertas. Las bahías SATA vacías quedan apagadas.',
        'Le mode état suit la santé du pool, l’activité et les alertes. Les baies SATA vides restent éteintes.',
        'La modalità stato segue salute del pool, attività e avvisi. I vani SATA vuoti restano spenti.',
        'Statusmodus volgt poolgezondheid, activiteit en meldingen. Lege SATA-vakken blijven uit.',
        '状态模式跟随池健康、活动和警报。空 SATA 槽位保持熄灭。'
    ],
    'Read the power and reset button states once. This does not press a button or change its action.': [
        'Liest Power- und Reset-Taste einmal. Drückt keine Taste und ändert ihre Funktion nicht.',
        'Lee una vez el estado de los botones de encendido y reinicio. No pulsa botones ni cambia su acción.',
        'Lit une fois l’état des boutons d’alimentation et de réinitialisation. Ne presse aucun bouton et ne change pas son action.',
        'Legge una volta lo stato dei pulsanti di alimentazione e reset. Non preme pulsanti né cambia la loro azione.',
        'Leest eenmaal de aan-uit- en resetknopstatus. Drukt geen knop in en wijzigt de werking niet.',
        '读取一次电源和重置按钮状态。不会按下按钮或更改其操作。'
    ],
    'Hold the power button for the selected duration to shut down safely. The service ignores presses for the first 60 seconds after it starts. Restart the service after changing the hold duration.':
        [
            'Halte die Power-Taste für die gewählte Dauer zum sicheren Herunterfahren. Der Dienst ignoriert Tastendrücke in den ersten 60 Sekunden. Starte ihn nach Änderung der Haltedauer neu.',
            'Mantén el botón pulsado el tiempo elegido para apagar con seguridad. El servicio ignora pulsaciones los primeros 60 segundos. Reinícialo tras cambiar la duración.',
            'Maintenez le bouton pendant la durée choisie pour arrêter en sécurité. Le service ignore les appuis pendant les 60 premières secondes. Redémarrez-le après avoir changé la durée.',
            'Tieni premuto il pulsante per la durata scelta per arrestare in sicurezza. Il servizio ignora le pressioni nei primi 60 secondi. Riavvialo dopo aver cambiato la durata.',
            'Houd de knop de gekozen tijd ingedrukt om veilig af te sluiten. De dienst negeert drukken in de eerste 60 seconden. Herstart de dienst na wijziging van de duur.',
            '按住所选时长以安全关机。服务启动后的前 60 秒忽略按键。更改长按时长后请重启服务。'
        ],
    'Choose what the NAS does when mains power returns. The DXP4800 GT cannot read this setting back; the page shows the last command sent.': [
        'Wähle das Verhalten bei Stromwiederkehr. Der DXP4800 GT kann diese Einstellung nicht zurücklesen; angezeigt wird der zuletzt gesendete Befehl.',
        'Elige qué hace el NAS al volver la corriente. El DXP4800 GT no puede leer este ajuste; se muestra el último comando enviado.',
        'Choisissez le comportement au retour du courant. Le DXP4800 GT ne peut pas relire ce paramètre ; la page affiche la dernière commande envoyée.',
        'Scegli il comportamento al ritorno dell’alimentazione. Il DXP4800 GT non può rileggere l’impostazione; viene mostrato l’ultimo comando inviato.',
        'Kies wat de NAS doet wanneer de stroom terugkeert. De DXP4800 GT kan deze instelling niet teruglezen; de pagina toont het laatst verzonden commando.',
        '选择来电后 NAS 的行为。DXP4800 GT 无法回读此设置；页面显示最后发送的命令。'
    ],
    'Restores the complete saved configuration, including service enable settings. A running fan daemon sees the restored profile immediately.': [
        'Stellt die gesamte gespeicherte Konfiguration einschließlich Dienstaktivierung wieder her. Ein laufender Lüfterdienst übernimmt das Profil sofort.',
        'Restaura toda la configuración guardada, incluida la activación de servicios. El servicio de ventiladores activo recibe el perfil de inmediato.',
        'Restaure toute la configuration enregistrée, y compris l’activation des services. Le service des ventilateurs actif reçoit immédiatement le profil.',
        'Ripristina tutta la configurazione salvata, inclusa l’attivazione dei servizi. Il servizio ventole attivo riceve subito il profilo.',
        'Herstelt de volledige opgeslagen configuratie, inclusief ingeschakelde diensten. De actieve ventilatordienst ziet het herstelde profiel direct.',
        '恢复完整的已保存配置，包括服务启用设置。运行中的风扇服务会立即使用恢复后的配置。'
    ]
};
