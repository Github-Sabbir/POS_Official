// AI Assistant chat page (/Admin/AiAssistant).
//
// Kept out of the .cshtml on purpose: the markdown renderer below is full of
// regex literals, and Razor mangles backslash escapes inside an inline <script>
// (CS1009: Unrecognized escape sequence).
(function () {
    'use strict';

    var convUuid = null;
    var busy = false;
    var allowance = 0;   // meter denominator, read off the DOM on load
    var convSpend = 0;   // tokens this conversation has cost so far

    // Short forms (12k / 2m / 3b) come from ax-number.js, loaded by _Layout
    // ahead of this file. The fallbacks only matter if that ever stops being true.
    var fmt = window.axCompact || function (n) { return Number(n || 0).toLocaleString(); };
    var exact = window.axExact || function (n) { return Number(n || 0).toLocaleString(); };

    function $(id) { return document.getElementById(id); }
    function log() { return $('axaLog'); }
    function thread() { return $('axaThread'); }

    // ---------------- markdown ----------------
    // Deliberately small: it covers exactly the subset the assistant is
    // instructed to produce (tables, lists, headings, bold, inline + fenced
    // code). No external library, so the page stays self-contained.
    function esc(s) {
        return String(s == null ? '' : s)
            .replace(/&/g, '&amp;').replace(/</g, '&lt;')
            .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    }

    var RE_TABLE_SEP = /^\s*\|?[\s:-]*\|[\s|:-]*$/;
    var RE_LIST = /^\s*([-*]|\d+\.)\s+/;
    var RE_HEADING = /^(#{1,4})\s+(.*)$/;
    var RE_PIPE = /\|/;
    // Money/quantity cells get right-aligned. A long run of bare digits is NOT
    // one — account numbers, phone numbers and barcodes are identifiers, and
    // right-aligning them in bold reads as a total. So require a currency
    // symbol, thousands grouping, a decimal part or a percent sign; a plain
    // integer only counts up to 4 digits.
    var RE_NUMERIC = /^(?:[৳$€£]\s*-?[\d,]+(?:\.\d+)?|-?\d{1,3}(?:,\d{3})+(?:\.\d+)?|-?\d+\.\d+|-?\d{1,4})%?$/;

    function isTableStart(lines, i) {
        return RE_PIPE.test(lines[i]) && i + 1 < lines.length && RE_TABLE_SEP.test(lines[i + 1]);
    }

    function splitRow(line) {
        return line.replace(/^\s*\|/, '').replace(/\|\s*$/, '').split('|').map(function (c) {
            return c.trim();
        });
    }

    function inline(s) {
        return s.replace(/`([^`]+)`/g, '<code>$1</code>')
                .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
                .replace(/(^|[^*])\*([^*]+)\*/g, '$1<em>$2</em>');
    }

    function md(src) {
        var text = esc(src || '');
        var blocks = [];

        // Pull fenced code out first so nothing else rewrites its contents.
        text = text.replace(/```(\w*)\n?([\s\S]*?)```/g, function (_, lang, code) {
            blocks.push('<pre><code>' + code.replace(/\n$/, '') + '</code></pre>');
            return '  BLOCK' + (blocks.length - 1) + '  ';
        });

        var lines = text.split('\n');
        var out = [];
        var i = 0;

        while (i < lines.length) {
            var line = lines[i];

            if (isTableStart(lines, i)) {
                var head = splitRow(line);
                i += 2;
                var rows = [];
                while (i < lines.length && RE_PIPE.test(lines[i]) && lines[i].trim() !== '') {
                    rows.push(splitRow(lines[i]));
                    i++;
                }
                out.push('<div class="axa-tablewrap"><table><thead><tr>' +
                    head.map(function (h) { return '<th>' + inline(h) + '</th>'; }).join('') +
                    '</tr></thead><tbody>' +
                    rows.map(function (r) {
                        return '<tr>' + r.map(function (c) {
                            var cls = RE_NUMERIC.test(c) ? ' class="axa-num"' : '';
                            return '<td' + cls + '>' + inline(c) + '</td>';
                        }).join('') + '</tr>';
                    }).join('') +
                    '</tbody></table></div>');
                continue;
            }

            if (RE_LIST.test(line)) {
                var ordered = /^\s*\d+\./.test(line);
                var items = [];
                while (i < lines.length && RE_LIST.test(lines[i])) {
                    items.push('<li>' + inline(lines[i].replace(RE_LIST, '')) + '</li>');
                    i++;
                }
                var tag = ordered ? 'ol' : 'ul';
                out.push('<' + tag + '>' + items.join('') + '</' + tag + '>');
                continue;
            }

            var hm = line.match(RE_HEADING);
            if (hm) {
                out.push('<p><strong>' + inline(hm[2]) + '</strong></p>');
                i++;
                continue;
            }

            if (line.trim() === '') { i++; continue; }

            var para = [];
            while (i < lines.length && lines[i].trim() !== '' &&
                   !RE_LIST.test(lines[i]) && !RE_HEADING.test(lines[i]) && !isTableStart(lines, i)) {
                para.push(lines[i]);
                i++;
            }
            out.push('<p>' + inline(para.join('<br/>')) + '</p>');
        }

        return out.join('').replace(/  BLOCK(\d+)  /g, function (_, n) { return blocks[+n]; });
    }

    // ---------------- transcript ----------------
    function clearOpening() {
        var o = $('axaOpen');
        if (o) o.remove();
    }

    // A "Download PDF" action, shown only for answers the server flagged as a
    // report (i.e. containing a table).
    function downloadAction(messageUuid, canDownload) {
        if (!canDownload || !messageUuid) return '';
        // A real link, so middle-click / long-press behave normally.
        return '<div class="axa-actions"><a class="axa-dl" ' +
               'href="/Admin/AiAssistant/Download?uuid=' + encodeURIComponent(messageUuid) + '">' +
               '<i class="bi bi-file-earmark-arrow-down"></i>Download PDF</a></div>';
    }

    function turn(role, bodyHtml, extraHtml) {
        clearOpening();
        var t = thread();
        if (!t) return null;
        var d = document.createElement('div');
        d.className = 'axa-turn ' + (role === 'user' ? 'user' : 'bot');
        d.innerHTML =
            '<div class="axa-av"><i class="bi ' + (role === 'user' ? 'bi-person-fill' : 'bi-stars') + '"></i></div>' +
            '<div class="axa-col">' +
                '<div class="axa-who">' + (role === 'user' ? 'You' : 'Assistant') + '</div>' +
                '<div class="axa-say">' + bodyHtml + '</div>' +
                (extraHtml || '') +
            '</div>';
        t.appendChild(d);
        scrollDown();
        return d;
    }

    function scrollDown() {
        var l = log();
        if (l) l.scrollTop = l.scrollHeight;
    }

    function showTyping() {
        clearOpening();
        var t = thread();
        if (!t) return;
        var d = document.createElement('div');
        d.className = 'axa-turn bot';
        d.id = 'axaTyping';
        d.innerHTML =
            '<div class="axa-av"><i class="bi bi-stars"></i></div>' +
            '<div class="axa-col"><div class="axa-who">Assistant</div>' +
            '<div class="axa-dots"><i></i><i></i><i></i></div>' +
            '<div class="axa-elapsed" id="axaElapsed"></div></div>';
        t.appendChild(d);
        scrollDown();
    }

    // Reassurance during a long lookup — silence for 40s reads as "broken".
    function tickTyping(sec) {
        var el = $('axaElapsed');
        if (!el) return;
        el.textContent = sec < 8 ? 'Reading your data…'
            : sec < 25 ? 'Working through your data… ' + sec + 's'
            : 'Still working — larger questions take longer… ' + sec + 's';
    }

    function hideTyping() {
        var t = $('axaTyping');
        if (t) t.remove();
    }

    // The receipts strip: which API calls produced this answer. The assistant
    // reads data only through /api/v1, and this shows it rather than claims it.
    function receipts(trace) {
        if (!trace || !trace.length) return '';
        var chips = trace.map(function (t) {
            // Live answers arrive camelCased by the MVC serializer; a replayed
            // conversation carries the raw stored JSON, which is PascalCase.
            // Accept both rather than rendering "undefined rows".
            var ok   = (t.ok !== undefined) ? t.ok : t.Ok;
            var rows = (t.rows !== undefined) ? t.rows : t.Rows;
            var ms   = (t.ms !== undefined) ? t.ms : t.Ms;
            var ep = String(t.endpoint || t.Endpoint || t.tool || t.Tool || '');
            var sp = ep.indexOf(' ');
            var verb = sp > 0 ? ep.slice(0, sp) : 'CALL';
            var path = sp > 0 ? ep.slice(sp + 1) : ep;
            return '<span class="axa-chip' + (ok ? '' : ' is-fail') + '">' +
                   '<b>' + esc(verb) + '</b><code>' + esc(path) + '</code>' +
                   '<i>' + (ok ? (Number(rows || 0).toLocaleString() + ' rows') : 'failed') +
                   ' · ' + Number(ms || 0).toLocaleString() + 'ms</i></span>';
        }).join('');
        return '<div class="axa-receipts">' +
               '<div class="axa-rlabel"><i class="bi bi-database"></i>Read from your data</div>' +
               '<div class="axa-chips">' + chips + '</div></div>';
    }

    // ---------------- token meter ----------------
    function paintMeter(balance) {
        var meter = $('axaMeter'), val = $('axaBal'), fill = $('axaFill'), sub = $('axaSub');
        if (!meter || !val) return;

        val.textContent = fmt(balance);
        val.title = exact(balance) + ' tokens';

        var pct = allowance > 0 ? Math.max(0, Math.min(100, Math.round(balance * 100 / allowance)))
                                : (balance > 0 ? 100 : 0);
        if (fill) fill.style.width = pct + '%';

        var state = balance <= 0 ? 'empty' : (pct <= 20 ? 'low' : 'ok');
        meter.setAttribute('data-state', state);

        var mob = $('axaBalMob');
        if (mob) { mob.textContent = fmt(balance); mob.title = exact(balance) + ' tokens'; }
        document.body.classList.toggle('axa-low', state === 'low');
        document.body.classList.toggle('axa-empty', state === 'empty');

        if (sub) {
            if (balance <= 0) sub.textContent = 'Exhausted — ask your provider to top up.';
            else if (allowance > 0 && balance > allowance) sub.textContent = 'Topped up · ' + fmt(allowance) + '/mo';
            else if (allowance > 0) sub.textContent = pct + '% of ' + fmt(allowance) + ' left';
            else sub.textContent = fmt(balance) + ' remaining';
        }

        // A single answer can spend past the last of the balance, so the composer
        // is closed here rather than only on page load.
        if (balance <= 0) lockComposer('You are out of AI tokens. Contact your provider to top up.');
    }

    // ---------------- per-conversation spend ----------------
    // What this one conversation has cost, shown beside the Read-only badge.
    // Server-side it is AiConversations.TokensUsed; here it is seeded from the
    // history rail when a conversation is opened and topped up after each answer,
    // so the chip is right without re-fetching the list.
    function paintSpend(tokens) {
        convSpend = Math.max(0, Number(tokens) || 0);
        var title = convSpend
            ? exact(convSpend) + ' tokens spent in this conversation'
            : 'No tokens spent yet';

        [['axaSpend', 'axaSpendVal'], ['axaSpendMob', 'axaSpendMobVal']].forEach(function (ids) {
            var chip = $(ids[0]), val = $(ids[1]);
            if (!chip || !val) return;
            val.textContent = fmt(convSpend);
            chip.title = title;
            // A fresh conversation has spent nothing — an empty "0 tokens" chip
            // is just noise, so it stays hidden until the first answer lands.
            chip.hidden = convSpend <= 0;
        });
    }

    function lockComposer(why) {
        var box = $('axaBox'), send = $('axaSend');
        if (box) { box.disabled = true; box.value = ''; box.placeholder = why; }
        if (send) send.disabled = true;
    }

    // ---------------- send ----------------
    // Reads a response defensively: if a proxy ever returns an HTML error page,
    // r.json() would die with a bare "JSON.parse: unexpected character".
    function readJson(r) {
        return r.text().then(function (body) {
            try { return JSON.parse(body); }
            catch (e) {
                return {
                    success: false,
                    error: 'The server returned an unexpected response (HTTP ' + r.status + '). Please try again.'
                };
            }
        });
    }

    function finish(ok) {
        busy = false;
        var b = $('axaSend');
        if (b) b.disabled = false;
    }

    function fail(msg) {
        hideTyping();
        finish(false);
        turn('bot', '<div class="axa-err"><i class="bi bi-exclamation-triangle"></i><span>' +
                    esc(msg) + '</span></div>');
    }

    // The answer runs as a background job; this polls until it is ready. There is
    // no time limit on the server, so the only thing that ends the wait is the
    // job finishing.
    function poll(jobId, started) {
        fetch('/Admin/AiAssistant/AskStatus?jobId=' + encodeURIComponent(jobId), { credentials: 'same-origin' })
            .then(readJson)
            .then(function (d) {
                if (!d.success) { fail(d.error || 'That request expired. Please ask again.'); return; }

                if (!d.done) {
                    tickTyping(d.elapsed || Math.round((Date.now() - started) / 1000));
                    setTimeout(function () { poll(jobId, started); }, 1500);
                    return;
                }

                hideTyping();
                finish(true);

                if (!d.answered) {
                    turn('bot', '<div class="axa-err"><i class="bi bi-exclamation-triangle"></i><span>' +
                                esc(d.error || 'Something went wrong.') + '</span></div>');
                    if (d.balance !== undefined && d.balance !== null) paintMeter(Number(d.balance));
                    return;
                }

                convUuid = d.conversationUuid;
                turn('bot', md(d.answer), downloadAction(d.messageUuid, d.canDownload) + receipts(d.trace));
                paintMeter(Number(d.balance || 0));
                paintSpend(convSpend + Number(d.tokensUsed || 0));
                refreshHistory();
            })
            .catch(function (e) {
                // A dropped poll is not fatal — the job keeps running server-side,
                // so try again rather than losing the answer.
                setTimeout(function () { poll(jobId, started); }, 3000);
            });
    }

    function send() {
        if (busy) return;
        var box = $('axaBox');
        if (!box || box.disabled) return;
        var q = box.value.trim();
        if (!q) return;

        busy = true;
        var sendBtn = $('axaSend');
        if (sendBtn) sendBtn.disabled = true;
        box.value = '';
        box.style.height = 'auto';

        turn('user', md(q));
        showTyping();

        fetch('/Admin/AiAssistant/Ask', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            credentials: 'same-origin',
            body: JSON.stringify({ ConversationUuid: convUuid, Question: q })
        })
        .then(readJson)
        .then(function (d) {
            if (!d.success || !d.jobId) { fail(d.error || 'Could not start the request.'); return; }
            poll(d.jobId, Date.now());
        })
        .catch(function (e) { fail('Could not reach the assistant: ' + e.message); });
    }

    // ---------------- conversations ----------------
    function openingHtml() {
        return '<div class="axa-open" id="axaOpen">' +
               '<div class="axa-openmark"><i class="bi bi-stars"></i></div>' +
               '<div class="axa-openh">What would you like to know?</div>' +
               '<div class="axa-openp">Ask in plain English or Bangla. Every figure is fetched from your ' +
               'live records the moment you ask — nothing is remembered or guessed.</div>' +
               '<div class="axa-seeds">' +
               seed('bi-graph-up-arrow', 'What were my total sales this month?') +
               seed('bi-box-seam', 'Top 10 selling products this year') +
               seed('bi-person-exclamation', 'Which customers owe me the most?') +
               seed('bi-battery-half', 'Which products are low on stock?') +
               '</div></div>';
    }

    function seed(icon, text) {
        return '<button type="button" class="axa-seed"><i class="bi ' + icon + '"></i><span>' + text + '</span></button>';
    }

    function newChat() {
        convUuid = null;
        paintSpend(0);
        var t = thread();
        if (t) t.innerHTML = openingHtml();
        document.querySelectorAll('.axa-conv').forEach(function (el) { el.classList.remove('is-active'); });
        var box = $('axaBox');
        if (box && !box.disabled) box.focus();
    }

    function openConversation(uuid) {
        convUuid = uuid;
        var row = document.querySelector('.axa-conv[data-conv="' + uuid + '"]');
        paintSpend(row ? row.getAttribute('data-tokens') : 0);
        document.querySelectorAll('.axa-conv').forEach(function (el) {
            el.classList.toggle('is-active', el.getAttribute('data-conv') === uuid);
        });
        var t = thread();
        if (!t) return;
        t.innerHTML = '<div class="axa-turn bot"><div class="axa-av"><i class="bi bi-stars"></i></div>' +
                      '<div class="axa-col"><div class="axa-dots"><i></i><i></i><i></i></div></div></div>';

        fetch('/Admin/AiAssistant/Messages?uuid=' + encodeURIComponent(uuid), { credentials: 'same-origin' })
            .then(function (r) { return r.json(); })
            .then(function (d) {
                t.innerHTML = '';
                (d.messages || []).forEach(function (m) {
                    var extra = downloadAction(m.uuid, m.canDownload);
                    if (m.trace) {
                        try { extra += receipts(JSON.parse(m.trace)); } catch (e) { /* older rows */ }
                    }
                    turn(m.role === 'user' ? 'user' : 'bot', md(m.content), extra);
                });
                scrollDown();
            });
    }

    function refreshHistory() {
        fetch('/Admin/AiAssistant/Conversations', { credentials: 'same-origin' })
            .then(function (r) { return r.json(); })
            .then(function (d) {
                var host = $('axaList');
                if (!host) return;
                if (!d.conversations || !d.conversations.length) {
                    host.innerHTML = '<div class="axa-empty-rail">Nothing yet.</div>';
                    return;
                }
                host.innerHTML = d.conversations.map(function (c) {
                    return '<div class="axa-conv' + (c.uuid === convUuid ? ' is-active' : '') +
                           '" data-conv="' + esc(c.uuid) + '" data-tokens="' + Number(c.tokensUsed || 0) + '">' +
                           '<span class="axa-convdot"></span>' +
                           '<span class="axa-convtitle" title="' + esc(c.title) + '">' + esc(c.title) + '</span>' +
                           '<i class="bi bi-trash3 axa-del" data-del="' + esc(c.uuid) + '" title="Delete"></i></div>';
                }).join('');

                // The stored total is the authority — re-sync the chip in case a
                // second tab, or a failed answer that still cost tokens, moved it.
                var open = d.conversations.filter(function (c) { return c.uuid === convUuid; })[0];
                if (open) paintSpend(open.tokensUsed);
            });
    }

    function removeConversation(uuid) {
        window.axConfirm('Delete this conversation?', function () {
            fetch('/Admin/AiAssistant/DeleteConversation', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                credentials: 'same-origin',
                body: JSON.stringify({ Uuid: uuid })
            })
            .then(function (r) { return r.json(); })
            .then(function (d) {
                if (d.success) {
                    if (convUuid === uuid) newChat();
                    refreshHistory();
                } else {
                    window.axToast('Could not delete', 'error');
                }
            });
        }, { danger: true });
    }

    function clearAllConversations() {
        window.axConfirm('Delete all of your conversations? This cannot be undone.', function () {
            fetch('/Admin/AiAssistant/DeleteAllConversations', {
                method: 'POST', credentials: 'same-origin'
            })
            .then(function (r) { return r.json(); })
            .then(function (d) {
                if (d.success) {
                    newChat();
                    refreshHistory();
                    window.axToast((d.removed || 0) + ' conversation(s) deleted', 'success');
                } else {
                    window.axToast('Could not clear history', 'error');
                }
            });
        }, { danger: true });
    }

    // ---------------- developer mode ----------------
    // The receipts strip names internal endpoints and timings — useful when
    // diagnosing the assistant, noise for a shopkeeper. _Layout gates its own
    // dev tools on sessionStorage['bb.devmode'] (Ctrl+D → password); reuse that
    // signal rather than inventing a second switch.
    function isDevMode() {
        try { return sessionStorage.getItem('bb.devmode') === '1'; } catch (e) { return false; }
    }

    function refreshDevState() {
        document.body.classList.toggle('axa-dev', isDevMode());
    }

    // ---------------- fit to viewport ----------------
    // The panel must end exactly where the fixed footer starts. Measuring beats
    // a calc(): .main-content has its own padding and min-height, the sidebar can
    // collapse, and browser zoom changes everything. Anything left over shows up
    // as a scrollbar on the whole page, which is what this fixes.
    function fitPanel() {
        var el = document.querySelector('.axa');
        if (!el) return;
        var top = el.getBoundingClientRect().top;
        var footer = document.querySelector('.app-footer');
        var footerH = footer ? footer.getBoundingClientRect().height : 32;
        var gap = 12;
        // Phones: the browser chrome grows and shrinks while scrolling, so this
        // re-runs on resize; 320 keeps a usable chat on a short landscape screen.
        var floor = window.innerWidth <= 991 ? 320 : 420;
        var h = Math.max(floor, Math.round(window.innerHeight - top - footerH - gap));
        el.style.height = h + 'px';
    }

    // ---------------- history drawer (mobile) ----------------
    function drawer(open) {
        var rail = document.querySelector('.axa-rail');
        var back = $('axaBackdrop');
        if (!rail || !back) return;
        rail.classList.toggle('is-open', open);
        back.classList.toggle('is-open', open);
    }

    function drawerOpen() {
        var rail = document.querySelector('.axa-rail');
        return !!(rail && rail.classList.contains('is-open'));
    }

    // ---------------- wiring ----------------
    document.addEventListener('click', function (e) {
        if (e.target.closest('#axaMenu')) { drawer(!drawerOpen()); return; }
        if (e.target.closest('#axaBackdrop')) { drawer(false); return; }
        if (e.target.closest('#axaNew')) { newChat(); drawer(false); return; }
        if (e.target.closest('#axaClearAll')) { clearAllConversations(); return; }
        if (e.target.closest('#axaSend')) { send(); return; }

        var s = e.target.closest('.axa-seed');
        if (s) {
            var box = $('axaBox');
            if (box && !box.disabled) { box.value = s.textContent.trim(); send(); }
            return;
        }

        var del = e.target.closest('[data-del]');
        if (del) {
            e.stopPropagation();
            removeConversation(del.getAttribute('data-del'));
            return;
        }

        var conv = e.target.closest('.axa-conv');
        if (conv) { openConversation(conv.getAttribute('data-conv')); drawer(false); }
    });

    document.addEventListener('DOMContentLoaded', function () {
        document.body.classList.add('axa-page');
        refreshDevState();
        fitPanel();
        window.addEventListener('resize', fitPanel);
        // The sidebar collapse animates width over 0.3s and fires no resize event.
        setTimeout(fitPanel, 350);

        document.addEventListener('keydown', function (e) {
            if (e.key === 'Escape' && drawerOpen()) drawer(false);
            if ((e.ctrlKey || e.metaKey) && (e.key || '').toLowerCase() === 'd') {
                // The password dialog resolves asynchronously; poll briefly.
                var tries = 0;
                var t = setInterval(function () {
                    refreshDevState();
                    if (++tries > 20) clearInterval(t);
                }, 500);
            }
        });
        var sidebar = document.querySelector('.app-sidebar');
        if (sidebar && window.MutationObserver) {
            new MutationObserver(function () { setTimeout(fitPanel, 350); })
                .observe(sidebar, { attributes: true, attributeFilter: ['class'] });
        }

        // The meter denominator, so the client and server agree on what "20%
        // left" means. Published as an attribute rather than scraped back out of
        // the sub-line: that text is now compacted ("20k"), and a regex over it
        // would silently read 20 instead of 20,000.
        var meter = $('axaMeter');
        allowance = meter ? (parseInt(meter.getAttribute('data-allowance') || '0', 10) || 0) : 0;

        var box = $('axaBox');
        if (!box) return;
        // Enter sends, Shift+Enter starts a new line; the field grows with text.
        box.addEventListener('keydown', function (e) {
            if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); }
        });
        box.addEventListener('input', function () {
            this.style.height = 'auto';
            this.style.height = Math.min(this.scrollHeight, 168) + 'px';
        });
        if (!box.disabled) box.focus();
    });
})();
