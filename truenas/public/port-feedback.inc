<section class="unc-view" data-view="feedback">
    <article class="unc-card unc-fb" id="unc-feedback">
        <div class="unc-card-head"><h2><svg class="unc-ico" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12z"/></svg> TrueNAS port feedback</h2></div>
        <p class="unc-note">This report is for the TrueNAS port maintainers, not the original Unraid project. Nothing is sent automatically.</p>
        <div class="unc-fb-step">
            <h3>Describe what happened</h3>
            <label for="tn-feedback-description">Steps to reproduce, what you expected, and what happened instead</label>
            <textarea id="tn-feedback-description" rows="5" maxlength="4000" placeholder="Describe the issue or suggest an improvement"></textarea>
            <p class="unc-hint">Leave out passwords, hostnames and other private details.</p>
        </div>
        <div class="unc-fb-step">
            <h3>Preview your report</h3>
            <p class="unc-hint">Include a troubleshooting snapshot with system and firmware versions, memory and drive inventory, cooling and LED readings, and Ethernet link speeds. It excludes serial numbers, network addresses, settings files and logs.</p>
            <label class="tn-feedback-choice"><input id="tn-feedback-include" type="checkbox"> Include hardware summary</label>
            <div class="unc-actions"><button type="button" class="unc-btn" id="tn-feedback-preview">Generate preview</button></div>
            <pre id="tn-feedback-output" hidden></pre>
            <div class="unc-actions" id="tn-feedback-actions" hidden>
                <button type="button" class="unc-btn" id="tn-feedback-copy">Copy report</button>
                <button type="button" class="unc-btn" id="tn-feedback-download">Download report</button>
            </div>
            <p class="unc-hint" role="status" id="tn-feedback-status"></p>
        </div>
        <div class="unc-fb-step">
            <h3>Share with the port maintainers</h3>
            <p class="unc-hint">Open the TrueNAS port issue tracker separately and paste only the parts you want to share. GitHub issues are public.</p>
            <div class="unc-actions"><a class="unc-btn" id="tn-feedback-repo" href="https://github.com/Terror-Byter/ugreen-nas-control-truenas/issues" target="_blank" rel="noopener noreferrer">Open TrueNAS port issues</a></div>
        </div>
    </article>
</section>
