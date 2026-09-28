// Rename a field's label on Settings ▸ Add Product / Customers / Suppliers Setting.
// Markup contract (per row):  <button class="fr-edit" data-id data-name data-original>
// and the page sets  window.frUrl = '/Settings/<Controller>/UpdateName'.
// The dialog shows the CURRENT name and, for built-ins, the ORIGINAL (shipped) name, so
// the operator can always see what the field used to be called and put it back.
(function () {
    function el(tag, attrs, text) {
        var e = document.createElement(tag);
        for (var k in attrs || {}) e.setAttribute(k, attrs[k]);
        if (text != null) e.textContent = text;
        return e;
    }
    function toast(msg, type) { if (window.axToast) axToast(msg, type); else alert(msg); }

    function post(data) {
        var fd = new FormData();
        for (var k in data) fd.append(k, data[k]);
        return fetch(window.frUrl, { method: 'POST', body: fd }).then(function (r) { return r.json(); });
    }

    function open(btn) {
        var id = btn.getAttribute('data-id');
        var current = btn.getAttribute('data-name') || '';
        var original = btn.getAttribute('data-original') || '';

        var back = el('div', { 'class': 'fr-back' });
        var box = el('div', { 'class': 'fr-box', role: 'dialog', 'aria-modal': 'true' });
        box.appendChild(el('div', { 'class': 'fr-title' }, 'Edit field name'));

        var info = el('div', { 'class': 'fr-info' });
        var r1 = el('div'); r1.appendChild(el('span', { 'class': 'fr-k' }, 'Current name')); r1.appendChild(el('b', null, current)); info.appendChild(r1);
        if (original) {
            var r2 = el('div'); r2.appendChild(el('span', { 'class': 'fr-k' }, 'Original name')); r2.appendChild(el('b', null, original)); info.appendChild(r2);
        }
        box.appendChild(info);

        box.appendChild(el('label', { 'class': 'fr-lbl', 'for': 'frInput' }, 'New name'));
        var input = el('input', { id: 'frInput', type: 'text', maxlength: '100', 'class': 'fr-input' });
        input.value = current;
        box.appendChild(input);
        box.appendChild(el('div', { 'class': 'fr-hint' },
            'Only the label changes — saved data stays as it is. The new name shows on every screen that uses this field.'));

        var bar = el('div', { 'class': 'fr-bar' });
        if (original && original !== current) {
            var reset = el('button', { type: 'button', 'class': 'fr-btn fr-ghost' }, 'Reset to "' + original + '"');
            reset.onclick = function () { save({ id: id, reset: 'true' }); };
            bar.appendChild(reset);
        }
        var spacer = el('span', { style: 'flex:1' }); bar.appendChild(spacer);
        var cancel = el('button', { type: 'button', 'class': 'fr-btn fr-ghost' }, 'Cancel');
        var ok = el('button', { type: 'button', 'class': 'fr-btn fr-primary' }, 'Save');
        bar.appendChild(cancel); bar.appendChild(ok);
        box.appendChild(bar);

        function close() { back.remove(); document.removeEventListener('keydown', onKey); }
        function onKey(e) { if (e.key === 'Escape') close(); if (e.key === 'Enter' && document.activeElement === input) ok.click(); }
        function save(data) {
            ok.disabled = true;
            post(data).then(function (res) {
                if (res && res.success) { close(); location.reload(); }
                else { ok.disabled = false; toast((res && res.message) || 'Could not save the name', 'error'); }
            }).catch(function () { ok.disabled = false; toast('Could not save the name', 'error'); });
        }
        cancel.onclick = close;
        back.onclick = function (e) { if (e.target === back) close(); };
        ok.onclick = function () {
            var v = input.value.trim();
            if (!v) { toast('Field name is required', 'error'); input.focus(); return; }
            if (v === current) { close(); return; }
            save({ id: id, fieldName: v });
        };
        document.addEventListener('keydown', onKey);
        back.appendChild(box);
        document.body.appendChild(back);
        input.focus(); input.select();
    }

    document.addEventListener('click', function (e) {
        var btn = e.target.closest && e.target.closest('.fr-edit');
        if (btn) { e.preventDefault(); open(btn); }
    });
})();
