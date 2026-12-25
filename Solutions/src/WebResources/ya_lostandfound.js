/* 落とし物の管理: 返却のときの必須の切り替えと、問い合わせに条件の近い物品の一覧 */
var LostAndFound = window.LostAndFound || {};
(function () {
    'use strict';
    const VIEW = 'WebResource_match';
    const PAGE = 500;
    const SHOW = 10;
    // 一致した条件の重み。品目を最も重く見る
    const RULES = [
        { name: 'ya_item', label: '品目', weight: 4 },
        { name: 'ya_color', label: '色', weight: 2 },
        { name: 'ya_department', label: '場所', weight: 1 }
    ];
    const FORMATTED = '@OData.Community.Display.V1.FormattedValue';

    let _form = null;
    let _view = null;
    let _run = 0;

    const attr = function (name) { return _form.getAttribute(name); };
    const lookupId = function (name) {
        const v = attr(name) && attr(name).getValue();
        return v && v[0] ? v[0].id.replace(/[{}]/g, '').toLowerCase() : null;
    };

    // 返却日を入れたら、本人確認の方法を必須にする
    this.itemOnLoad = function (executionContext) {
        const form = executionContext.getFormContext();
        const returned = form.getAttribute('ya_returnedon');
        const check = form.getAttribute('ya_identitycheck');
        if (!returned || !check) { return; }
        const update = function () { check.setRequiredLevel(returned.getValue() ? 'required' : 'none'); };
        returned.addOnChange(update);
        update();
    };

    // getContentWindow() は、中の HTML を読み込み終える前に返ることがあるので、要素がそろうまで待つ
    const openView = async function (control) {
        for (let i = 0; i < 100; i++) {
            const view = await control.getContentWindow();
            if (view && view.document && view.document.readyState !== 'loading' && view.document.getElementById('rows')) { return view; }
            await new Promise(function (resolve) { window.setTimeout(resolve, 100); });
        }
        return null;
    };

    const show = function (message, rows) {
        const doc = _view.document;
        doc.getElementById('status').textContent = message;
        doc.getElementById('list').hidden = !rows.length;
        const body = doc.getElementById('rows');
        body.textContent = '';
        const selected = lookupId('ya_lostitem');
        const locked = attr('ya_lostitem').getUserPrivilege().canUpdate === false || _form.ui.getFormType() > 2;
        rows.forEach(function (r) {
            const tr = doc.createElement('tr');
            const cell = function (text) {
                const td = doc.createElement('td');
                td.textContent = text || '';
                tr.appendChild(td);
                return td;
            };
            const number = r.ya_lostitemnumber || '（番号なし）';
            const open = doc.createElement('button');
            open.type = 'button';
            open.className = 'link';
            open.textContent = number;
            open.onclick = function () { Xrm.Navigation.navigateTo({ pageType: 'entityrecord', entityName: 'ya_lostitem', entityId: r.ya_lostitemid }, { target: 2, width: { value: 80, unit: '%' } }); };
            cell('').appendChild(open);
            cell(r.hits.join('・'));
            cell(r.ya_name);
            cell(r['_ya_item_value' + FORMATTED]);
            cell(r['_ya_color_value' + FORMATTED]);
            cell(r['_ya_department_value' + FORMATTED]);
            cell(r['ya_foundon' + FORMATTED]);
            const td = cell('');
            if (r.ya_lostitemid === selected) {
                td.textContent = '選択中';
            } else if (!locked) {
                const pick = doc.createElement('button');
                pick.type = 'button';
                pick.textContent = '選ぶ';
                pick.setAttribute('aria-label', number + ' を選ぶ');
                pick.onclick = function () {
                    attr('ya_lostitem').setValue([{ id: r.ya_lostitemid, entityType: 'ya_lostitem', name: number }]);
                    show(number + ' を [該当する物品] に入れました。フォームを保存してください。', rows);
                };
                td.appendChild(pick);
            }
            body.appendChild(tr);
        });
    };

    const search = async function () {
        if (!_view) { return; }
        const run = ++_run;
        const rules = RULES.map(function (r) { return { name: r.name, label: r.label, weight: r.weight, id: lookupId(r.name) }; }).filter(function (r) { return r.id; });
        if (!rules.length) {
            show('品目・色・心当たりの場所のどれかを入力すると、条件の近い物品を表示します。', []);
            return;
        }
        show('検索しています…', []);
        let filter = 'statecode eq 0 and ya_returnedon eq null and ya_disposedon eq null and (' + rules.map(function (r) { return '_' + r.name + '_value eq ' + r.id; }).join(' or ') + ')';
        const lost = attr('ya_loston').getValue();
        if (lost) {
            // 落とした日時は記憶に頼るので、1 日の余裕を見る
            filter += ' and (ya_foundon eq null or ya_foundon ge ' + new Date(lost.getTime() - 86400000).toISOString() + ')';
        }
        try {
            const result = await Xrm.WebApi.retrieveMultipleRecords('ya_lostitem', '?$select=ya_lostitemnumber,ya_name,ya_foundon,_ya_item_value,_ya_color_value,_ya_department_value&$filter=' + filter + '&$orderby=ya_foundon desc', PAGE);
            if (run !== _run || !_view) { return; }
            const rows = result.entities;
            rows.forEach(function (r) {
                const hit = rules.filter(function (x) { return r['_' + x.name + '_value'] === x.id; });
                r.hits = hit.map(function (x) { return x.label; });
                r.score = hit.reduce(function (sum, x) { return sum + x.weight; }, 0);
            });
            // sort は安定なので、同じ点の中では拾得日時の新しい順が残る
            rows.sort(function (a, b) { return b.score - a.score; });
            const count = rows.length + (result.nextLink ? ' 件以上' : ' 件') + 'あります。';
            show(!rows.length ? '条件の近い物品はありません。' : count + (rows.length > SHOW ? '条件の近い ' + SHOW + ' 件を表示しています。' : '条件の近い順に表示しています。'), rows.slice(0, SHOW));
        } catch (e) {
            if (run === _run && _view) { show('検索できませんでした。物品を読む権限があるか確認してください。', []); }
        }
    };

    const bindView = async function (form) {
        const control = form.getControl(VIEW);
        const view = control && await openView(control);
        if (!view || _form !== form) { return; }
        _view = view;
        // フォームが描画し直されて一覧だけが読み込み直されたときは、つなぎ直す
        view.addEventListener('pagehide', function () {
            if (_view !== view) { return; }
            _view = null;
            window.setTimeout(function () {
                if (_form === form && !_view) { bindView(form).catch(function () { }); }
            }, 500);
        }, { once: true });
        await search();
    };

    this.inquiryOnLoad = async function (executionContext) {
        const form = executionContext.getFormContext();
        _form = form;
        _view = null;
        _run++;
        RULES.map(function (r) { return r.name; }).concat(['ya_loston', 'ya_lostitem']).forEach(function (name) {
            attr(name).removeOnChange(search);
            attr(name).addOnChange(search);
        });
        // 「保存してください」の案内を、保存の後まで残さない
        form.data.entity.removeOnPostSave(search);
        form.data.entity.addOnPostSave(search);
        await bindView(form);
    };
}).call(LostAndFound);
