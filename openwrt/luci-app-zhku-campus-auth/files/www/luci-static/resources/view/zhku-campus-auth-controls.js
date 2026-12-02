'use strict';
'require view';
'require rpc';
'require uci';
'require ui';
'require poll';

const config = 'zhku-campus-auth';
const getStatus = rpc.declare({
	object: 'zhku_campus_auth',
	method: 'status',
	expect: { '': {} }
});
const probeStatus = rpc.declare({
	object: 'zhku_campus_auth',
	method: 'probe',
	expect: { '': {} },
	reject: true
});
const loginAccount = rpc.declare({
	object: 'zhku_campus_auth', method: 'login', params: ['profile'],
	expect: { '': {} }, reject: true
});
const logoutAccount = rpc.declare({
	object: 'zhku_campus_auth', method: 'logout', expect: { '': {} }, reject: true
});

const stateLabels = {
	disabled: _('自动守护已关闭'),
	stopped: _('自动守护未运行'),
	paused: _('自动守护已暂停'),
	checking: _('正在检查校园网'),
	online: _('已通过认证'),
	offline: _('尚未认证'),
	authenticating: _('正在重新认证'),
	unknown: _('无法确认认证状态'),
	unsupported: _('认证方式不受支持'),
	failed: _('认证后未确认在线'),
	logout_failed: _('注销后未确认离线'),
	missing_credentials: _('请选择有效的认证账号')
};

function initialDraft() {
	const main = uci.get(config, 'main') || {};
	const accounts = uci.sections(config, 'account').map(section => ({
		id: section['.name'],
		username: section.username || '',
		hasPassword: !!section.password
	}));
	if (main.username && main.password)
		accounts.unshift({ id: 'legacy', username: main.username, hasPassword: true });

	const selected = main.active_profile || (accounts.some(account => account.id === 'legacy') ? 'legacy' : 'none');
	return {
		accounts,
		selected: accounts.some(account => account.id === selected) ? selected : 'none',
		enabled: main.enabled === '1',
		interval: main.interval || '30'
	};
}

function stageChanges(saved, draft) {
	for (const account of saved.accounts) {
		if (draft.accounts.some(item => item.id === account.id))
			continue;
		if (account.id === 'legacy') {
			uci.unset(config, 'main', 'username');
			uci.unset(config, 'main', 'password');
		} else {
			uci.remove(config, account.id);
		}
	}
	for (const account of draft.accounts) {
		const previous = saved.accounts.find(item => item.id === account.id);
		const section = account.id === 'legacy' ? 'main' : account.id;
		if (!previous)
			uci.add(config, 'account', section);
		if (!previous || previous.username !== account.username)
			uci.set(config, section, 'username', account.username);
		if (account.password)
			uci.set(config, section, 'password', account.password);
	}
	uci.set(config, 'main', 'enabled', draft.enabled ? '1' : '0');
	uci.set(config, 'main', 'active_profile', draft.selected);
	uci.set(config, 'main', 'interval', String(Number(draft.interval)));
	return uci.save();
}

function button(label, kind, click) {
	return E('button', {
		type: 'button', class: 'cbi-button cbi-button-' + kind, click
	}, label);
}

function metric(label, value) {
	return E('div', { class: 'zhku-metric' }, [E('dt', {}, label), value]);
}

function badge(label, className) {
	return E('span', { class: 'zhku-badge ' + className }, label);
}

return view.extend({
	load: function() {
		return Promise.all([uci.load(config), getStatus().catch(() => null)]);
	},

	handleSave: null,
	handleSaveApply: null,
	handleReset: null,

	render: function(data) {
		let saved = initialDraft();
		let draft = { ...saved, accounts: saved.accounts.slice() };
		let busy = false;
		let needsApply = false;
		const readonly = !L.hasViewPermission();
		const statusLabel = badge(_('正在读取状态…'), '');
		statusLabel.setAttribute('role', 'status');
		const ip = E('dd', {}, '—');
		const mac = E('dd', {}, '—');
		const currentAccount = E('dd', {}, '—');
		const onlineAccount = E('dd', {}, '—');
		const list = E('div', { class: 'zhku-accounts' });
		const message = E('p', { class: 'zhku-message', role: 'status' });
		const actionMessage = E('p', { class: 'zhku-message zhku-note', role: 'status' });
		const actionHint = E('p', { class: 'zhku-message zhku-note' });
		let manualStatus = null;
		let probing = false;
		let acting = false;

		function updateStatus(reply, liveProbe) {
			if (!liveProbe && (probing || acting))
				return;
			if (!liveProbe && manualStatus) {
				if (!reply?.checkedAt || reply.checkedAt <= manualStatus.checkedAt)
					reply = manualStatus;
				else
					manualStatus = null;
			}
			const state = reply?.state;
			statusLabel.textContent = reply ? stateLabels[state] || _('状态未知') : _('无法读取状态');
			statusLabel.className = 'zhku-badge ' + (state === 'online' ? 'zhku-online' : '');
			ip.textContent = reply?.ip || '—';
			const address = reply?.mac || '';
			mac.textContent = /^[0-9a-f]{12}$/i.test(address)
				? address.match(/../g).join(':').toUpperCase() : address || '—';
			onlineAccount.textContent = reply?.onlineAccount || (state === 'online' ? _('服务器未返回账号') : '—');
		}
		updateStatus(data[1]);
		poll.add(() => getStatus().then(updateStatus).catch(() => updateStatus(null)), 5);
		updateCurrentAccount();

		const guard = E('input', { type: 'checkbox', id: 'zhku-guard' });
		const interval = E('input', {
			type: 'number', id: 'zhku-interval', min: 30, max: 3600, step: 1,
			inputmode: 'numeric'
		});
		const add = button(_('添加账号'), 'add', () => editAccount());
		const refresh = button(_('刷新状态'), 'action', async () => {
			if (probing || acting)
				return;
			probing = true;
			refreshActions();
			statusLabel.textContent = _('正在查询…');
			try {
				manualStatus = await probeStatus();
				updateStatus(manualStatus, true);
			} catch (_) {
				manualStatus = null;
				updateStatus(null, true);
			} finally {
				probing = false;
				refreshActions();
			}
		});
		const login = button(_('立即认证'), 'apply', () => runAction(true));
		const logout = button(_('注销'), 'remove', () => {
			ui.showModal(_('注销校园网'), [
				E('p', {}, _('注销会断开这台路由器的校园网会话，并暂停自动守护。')),
				E('div', { class: 'right' }, [
					button(_('取消'), 'reset', () => ui.hideModal()), ' ',
					button(_('确认注销'), 'remove', () => {
						ui.hideModal();
						runAction(false);
					})
				])
			]);
		});
		const apply = button(_('保存并应用'), 'apply', applySettings);
		const reset = button(_('放弃更改'), 'reset', () => {
			draft = { ...saved, accounts: saved.accounts.slice() };
			renderDraft();
		});
		guard.addEventListener('change', () => {
			if (guard.checked && !selectedAccount()) {
				guard.checked = false;
				message.textContent = _('请先添加或选择一个可用账号。');
				return;
			}
			draft.enabled = guard.checked;
			refreshActions();
		});
		interval.addEventListener('input', () => {
			draft.interval = interval.value;
			refreshActions();
		});

		function selectedAccount() {
			return draft.accounts.find(account => account.id === draft.selected && account.hasPassword);
		}

		function savedSelection() {
			const account = selectedAccount();
			return account && !account.password && saved.accounts.some(item =>
				item.id === account.id && item.username === account.username && item.hasPassword);
		}

		async function runAction(signIn) {
			if (acting || busy || probing || needsApply || (signIn && !savedSelection()))
				return;
			acting = true;
			renderDraft();
			actionMessage.textContent = signIn ? _('正在认证…') : _('正在注销…');
			try {
				const reply = signIn ? await loginAccount(draft.selected) : await logoutAccount();
				if (reply.state === 'busy') {
					actionMessage.textContent = _('认证任务正在运行，请稍后重试。');
					return;
				}
				if (reply.state === 'already_online') {
					manualStatus = { ...reply, state: 'online' };
					actionMessage.textContent = _('已有在线会话。需要换账号时，请先注销。');
				} else {
					manualStatus = reply;
					actionMessage.textContent = stateLabels[reply.state] || _('操作结果未知');
				}
				if (reply.guardPaused)
					actionMessage.textContent += ' ' + _('自动守护已暂停，重新认证成功后恢复。');
				updateStatus(manualStatus, true);
			} catch (_) {
				actionMessage.textContent = _('未收到操作结果，请刷新状态后重试。');
			} finally {
				acting = false;
				renderDraft();
			}
		}

		function updateCurrentAccount() {
			currentAccount.textContent = saved.accounts.find(account => account.id === saved.selected)?.username || '—';
		}

		function refreshActions() {
			const changed = JSON.stringify(draft) !== JSON.stringify(saved);
			guard.disabled = readonly || busy || acting || needsApply;
			interval.disabled = readonly || busy || acting || needsApply;
			add.disabled = readonly || busy || acting || needsApply;
			apply.disabled = readonly || busy || acting || (!changed && !needsApply);
			reset.disabled = readonly || busy || acting || !changed || needsApply;
			refresh.disabled = busy || acting || probing;
			login.disabled = readonly || busy || acting || probing || needsApply || !savedSelection();
			logout.disabled = readonly || busy || acting || probing || needsApply;
			actionHint.textContent = !readonly && selectedAccount() && !savedSelection()
				? _('新增或修改的账号需要先保存并应用。') : '';
			message.textContent = needsApply ? _('设置已暂存，等待应用。')
				: changed ? _('有未应用的更改') : '';
		}

		function renderDraft() {
			guard.checked = draft.enabled;
			interval.value = draft.interval;
			const rows = draft.accounts.map(account => {
				const selected = account.id === draft.selected;
				const radio = E('input', {
					type: 'radio', name: 'zhku-account',
					disabled: readonly || busy || acting || needsApply || !account.hasPassword ? '' : null
				});
				radio.checked = selected;
				radio.addEventListener('change', () => {
					draft.selected = account.id;
					renderDraft();
					list.querySelector('input:checked')?.focus();
				});
				const edit = button(_('编辑'), 'edit', () => editAccount(account));
				const remove = button(_('删除'), 'remove', () => confirmRemove(account));
				edit.disabled = remove.disabled = readonly || busy || acting || needsApply;
				return E('div', { class: 'zhku-account' }, [
					E('label', { class: 'zhku-account-choice' }, [
						radio,
						E('span', { class: 'zhku-username' }, account.username || _('未命名账号')),
						selected ? badge(_('已选'), '') : '',
						account.hasPassword ? '' : badge(_('缺少密码'), '')
					]),
					E('div', { class: 'zhku-row-actions' }, [edit, remove])
				]);
			});
			list.replaceChildren(...(rows.length ? rows : [
				E('p', { class: 'zhku-empty' }, _('还没有保存的账号。添加后即可选用。'))
			]));
			refreshActions();
		}

		function editAccount(account) {
			const username = E('input', {
				type: 'text', id: 'zhku-editor-username', value: account?.username || '',
				maxlength: 256, required: '', autocomplete: 'off'
			});
			const password = E('input', {
				type: 'password', id: 'zhku-editor-password', maxlength: 1024,
				autocomplete: 'new-password', required: account?.hasPassword ? null : '',
				placeholder: account?.hasPassword ? _('留空保留原密码') : ''
			});
			const error = E('p', { class: 'zhku-message', role: 'alert' });
			const form = E('form', { class: 'zhku-editor' }, [
				E('label', { for: username.id }, _('校园网账号')), username,
				E('label', { for: password.id }, _('校园网密码')), password, error,
				E('div', { class: 'zhku-row-actions' }, [
					button(_('取消'), 'reset', () => ui.hideModal()),
					E('button', { type: 'submit', class: 'cbi-button cbi-button-positive' },
						account ? _('保存修改') : _('添加'))
				])
			]);
			form.addEventListener('submit', event => {
				event.preventDefault();
				const name = username.value.trim();
				const secret = password.value;
				if (!name || (!secret && !account?.hasPassword)) {
					error.textContent = _('请填写账号和密码。');
					return;
				}
				if (draft.accounts.some(item => item.id !== account?.id && item.username === name)) {
					error.textContent = _('这个账号已保存，可直接编辑。');
					return;
				}
				const prefix = 'account_' + Date.now().toString(36);
				let id = account?.id || prefix;
				for (let i = 1; !account && draft.accounts.some(item => item.id === id); i++)
					id = prefix + '_' + i;
				const next = { ...account, id, username: name, hasPassword: true };
				if (secret)
					next.password = secret;
				draft.accounts = account ? draft.accounts.map(item => item.id === id ? next : item)
					: draft.accounts.concat(next);
				if (draft.selected === 'none')
					draft.selected = id;
				ui.hideModal();
				renderDraft();
			});
			ui.showModal(account ? _('编辑账号') : _('添加账号'), [form]);
			username.focus();
		}

		function confirmRemove(account) {
			const selected = draft.selected === account.id;
			ui.showModal(_('删除账号'), [
				E('p', {}, _('确定删除账号 %s？').format(account.username)),
				selected ? E('p', {}, _('删除后请重新选择账号。未选择时，应用设置将关闭自动守护。')) : '',
				E('div', { class: 'right' }, [
					button(_('取消'), 'reset', () => ui.hideModal()),
					' ',
					button(_('删除'), 'remove', () => {
						draft.accounts = draft.accounts.filter(item => item.id !== account.id);
						if (selected) {
							draft.selected = 'none';
							draft.enabled = false;
						}
						ui.hideModal();
						renderDraft();
						add.focus();
					})
				])
			]);
		}

		async function applySettings() {
			const seconds = Number(draft.interval);
			if (!/^\d+$/.test(draft.interval) || !Number.isInteger(seconds) || seconds < 30 || seconds > 3600) {
				message.textContent = _('检查间隔须为 30 到 3600 秒。');
				interval.focus();
				return;
			}
			if (draft.enabled && !selectedAccount()) {
				message.textContent = _('请先选择一个可用账号。');
				return;
			}
			busy = true;
			renderDraft();
			let feedback;
			try {
				if (!needsApply)
					await stageChanges(saved, draft);
				needsApply = true;
				await uci.apply();
				needsApply = false;
				saved = initialDraft();
				draft = { ...saved, accounts: saved.accounts.slice() };
				updateCurrentAccount();
				feedback = _('设置已应用。');
				getStatus().then(updateStatus).catch(() => updateStatus(null));
			} catch (_) {
				feedback = needsApply ? _('应用失败，请重试或重新加载页面检查设置。')
					: _('暂存失败，请重新加载页面后检查设置。');
			} finally {
				busy = false;
				renderDraft();
				message.textContent = feedback;
			}
		}

		renderDraft();
		return E('div', { class: 'zhku-page' }, [
			E('link', { rel: 'stylesheet', href: L.resource('zhku-campus-auth.css') }),
			E('header', { class: 'zhku-header' }, [
				E('h2', {}, _('校园网认证')),
				E('p', {}, _('白云校区办公区 · 通过路由器 WAN 接入校园网'))
			]),
			E('section', { class: 'zhku-card', 'aria-label': _('连接状态') }, [
				E('div', { class: 'zhku-card-heading' }, [
					E('h3', {}, _('连接状态')),
					E('div', { class: 'zhku-row-actions' }, [statusLabel, refresh])
				]),
				E('dl', { class: 'zhku-metrics' }, [
					metric(_('在线账号'), onlineAccount),
					metric(_('下次认证账号'), currentAccount),
					metric(_('IP 地址'), ip),
					metric(_('在线 MAC'), mac)
				]),
				E('div', { class: 'zhku-row-actions zhku-note' }, [login, logout]),
				actionHint, actionMessage
			]),
			E('section', { class: 'zhku-card', 'aria-label': _('认证账号') }, [
				E('div', { class: 'zhku-card-heading' }, [E('h3', {}, _('认证账号')), add]),
				list,
				E('p', { class: 'zhku-note' }, _('立即认证使用选中的账号。保存并应用后，它也会用于自动守护。'))
			]),
			E('section', { class: 'zhku-card', 'aria-label': _('自动守护') }, [
				E('div', { class: 'zhku-card-heading' }, [
					E('h3', {}, _('自动守护')),
					E('label', { class: 'zhku-switch' }, [guard, _('启用断线重连')])
				]),
				E('div', { class: 'zhku-setting' }, [
					E('label', { for: interval.id }, _('检查间隔')),
					E('div', {}, [interval, ' ', _('秒')])
				])
			]),
			E('div', { class: 'zhku-footer' }, [message, E('div', { class: 'zhku-row-actions' }, [reset, apply])])
		]);
	}
});
