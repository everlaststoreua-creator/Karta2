/* ============================================
   EDITOR.JS - РЕДАКТОР КАРТЫ
   + Marker Icons (IconPack) - FIXED
   + TEXT TOOL (rotate/scale)
   + МОБИЛЬНАЯ ОПТИМИЗАЦИЯ
   ============================================ */

class MapEditor {
    constructor() {
        this.isActive = false;
        this.currentTool = 'pointer';
        this.adminSession = null;
        this._updateDebounceTimer = null;
        this.isMobile = this.detectMobile();

        this.currentMarkerIconId =
            (CONFIG.markerDefaults && CONFIG.markerDefaults.iconId)
                ? CONFIG.markerDefaults.iconId
                : 'STANDART';

        // DOM элементы
        this.editorOverlay = document.getElementById('editorOverlay');
        this.editorPanel = document.getElementById('editorPanel');
        this.editorModeBtn = document.getElementById('editorModeBtn');
        this.editorLoginForm = document.getElementById('editorLoginForm');
        this.editorPassword = document.getElementById('editorPassword');
        this.editorError = document.getElementById('editorError');
        this.closeEditorBtn = document.getElementById('closeEditor');
        this.exitEditorBtn = document.getElementById('exitEditor');

        // Инструменты
        this.toolBtns = document.querySelectorAll('.tool-btn');
        this.objectNameInput = document.getElementById('objectName');
        this.objectTypeSelect = document.getElementById('objectType');
        this.objectColorInput = document.getElementById('objectColor');

        // ✅ ИКОНКИ МАРКЕРОВ
        this.markerIconGroup = document.getElementById('markerIconGroup');
        this.markerIconSelect = document.getElementById('markerIcon');

        // ✅ ТЕКСТ
        this.textPropsGroup = document.getElementById('textPropsGroup');
        this.textValueInput = document.getElementById('textValue');
        this.textRotationInput = document.getElementById('textRotation');
        this.textScaleInput = document.getElementById('textScale');

        this.deleteObjectBtn = document.getElementById('deleteObjectBtn');
        this.saveChangesBtn = document.getElementById('saveChangesBtn');
        this.clearMapBtn = document.getElementById('clearMapBtn');

        this.setupMarkerIconSelect();
        this.setupEventListeners();
        this.checkAdminSession();
        this.optimizeForDevice();

        this.updateExtraUIByType(this.objectTypeSelect ? this.objectTypeSelect.value : '');
    }

    detectMobile() {
        return window.innerWidth <= 768 || /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(navigator.userAgent);
    }

    optimizeForDevice() {
        if (this.isMobile) {
            console.log('[Editor] Оптимизация интерфейса для мобильных');
            this.adjustEditorForMobile();
        }
    }

    adjustEditorForMobile() {
        // Оптимизировать размеры кнопок и полей
        if (this.editorPanel) {
            this.editorPanel.style.maxHeight = '100vh';
        }

        // Скрыть некоторые элементы на мобильных или сделать их более компактными
        const toolSection = this.editorPanel?.querySelector('.tool-section');
        if (toolSection && this.isMobile) {
            // Инструменты будут отображаться в строку на мобильных
            const buttons = toolSection.querySelectorAll('.tool-btn');
            buttons.forEach(btn => {
                btn.style.flex = '1 1 calc(50% - 4px)';
                btn.style.minWidth = 'auto';
                btn.style.padding = '8px 4px';
                btn.style.fontSize = '12px';
            });
        }
    }

    /* ============================================
       MARKER ICON SELECT
       ============================================ */

    setupMarkerIconSelect() {
        if (!this.markerIconSelect) return;

        const list = Array.isArray(CONFIG.markerIcons) ? CONFIG.markerIcons : [];
        this.markerIconSelect.innerHTML = '';

        if (list.length === 0) {
            const opt = document.createElement('option');
            opt.value = 'DOT';
            opt.textContent = 'DOT (нет CONFIG.markerIcons)';
            this.markerIconSelect.appendChild(opt);
            this.currentMarkerIconId = 'DOT';
            this.markerIconSelect.value = 'DOT';
            return;
        }

        for (const it of list) {
            if (!it || !it.id) continue;
            const opt = document.createElement('option');
            opt.value = it.id;
            opt.textContent = it.name || it.id;
            this.markerIconSelect.appendChild(opt);
        }

        const desired = this.currentMarkerIconId || (CONFIG.markerDefaults && CONFIG.markerDefaults.iconId) || 'DOT';
        const has = [...this.markerIconSelect.options].some(o => o.value === desired);
        this.markerIconSelect.value = has ? desired : (this.markerIconSelect.options[0]?.value || 'DOT');
        this.currentMarkerIconId = this.markerIconSelect.value;

        this.markerIconSelect.addEventListener('change', () => {
            this.currentMarkerIconId = this.markerIconSelect.value || this.currentMarkerIconId;

            if (window.cityMap && window.cityMap.selectedObject && window.cityMap.selectedObject.type === 'marker') {
                this.updateSelectedObject();
            }
        });
    }

    getCurrentMarkerIconId() {
        return this.currentMarkerIconId;
    }

    /* ============================================
       UI SHOW/HIDE BY TYPE
       ============================================ */

    updateExtraUIByType(type) {
        if (this.markerIconGroup) {
            this.markerIconGroup.style.display = (type === 'marker') ? 'flex' : 'none';
        }
        if (this.textPropsGroup) {
            this.textPropsGroup.style.display = (type === 'text') ? 'flex' : 'none';
        }
    }

    /* ============================================
       СОБЫТИЯ
       ============================================ */

    setupEventListeners() {
        if (this.editorModeBtn) this.editorModeBtn.addEventListener('click', () => this.showLoginForm());
        if (this.closeEditorBtn) this.closeEditorBtn.addEventListener('click', () => this.hideLoginForm());
        if (this.editorLoginForm) this.editorLoginForm.addEventListener('submit', (e) => this.handleLogin(e));
        if (this.exitEditorBtn) this.exitEditorBtn.addEventListener('click', () => this.exitEditor());

        this.toolBtns.forEach(btn => {
            btn.addEventListener('click', (e) => this.selectTool(e.currentTarget));
        });

        if (this.deleteObjectBtn) this.deleteObjectBtn.addEventListener('click', () => this.deleteSelectedObject());
        if (this.saveChangesBtn) this.saveChangesBtn.addEventListener('click', () => this.saveChanges());
        if (this.clearMapBtn) this.clearMapBtn.addEventListener('click', () => this.clearMap());

        if (this.objectNameInput) this.objectNameInput.addEventListener('change', () => this.debouncedUpdate());

        if (this.objectTypeSelect) {
            this.objectTypeSelect.addEventListener('change', () => {
                const t = this.objectTypeSelect.value || (window.cityMap && window.cityMap.selectedObject ? window.cityMap.selectedObject.type : '');
                this.updateExtraUIByType(t);
                this.debouncedUpdate();
            });
        }

        if (this.objectColorInput) this.objectColorInput.addEventListener('change', () => this.debouncedUpdate());

        // ✅ text inputs с дебаунсом
        if (this.textValueInput) this.textValueInput.addEventListener('input', () => this.debouncedUpdate());
        if (this.textRotationInput) this.textRotationInput.addEventListener('input', () => this.debouncedUpdate());
        if (this.textScaleInput) this.textScaleInput.addEventListener('input', () => this.debouncedUpdate());

        document.addEventListener('keydown', (e) => this.handleHotkeys(e));
    }

    /* ============================================
       АУТЕНТИФИКАЦИЯ
       ============================================ */

    showLoginForm() {
        if (!this.editorOverlay) return;
        this.editorOverlay.classList.remove('hidden');
        if (this.editorPassword) this.editorPassword.focus();
        if (this.editorError) this.editorError.classList.add('hidden');
    }

    hideLoginForm() {
        if (!this.editorOverlay) return;
        this.editorOverlay.classList.add('hidden');
        if (this.editorPassword) this.editorPassword.value = '';
    }

    handleLogin(e) {
        e.preventDefault();
        const password = this.editorPassword ? this.editorPassword.value : '';

        if (password === CONFIG.admin.password) {
            this.startAdminSession();
            this.hideLoginForm();
            this.enterEditor();
        } else {
            this.showError('Неверный пароль');
        }
    }

    startAdminSession() {
        const expiresAt = Date.now() + CONFIG.admin.sessionDuration;
        this.adminSession = {
            token: 'session_' + Math.random().toString(36).substr(2),
            startedAt: Date.now(),
            expiresAt: expiresAt
        };

        sessionStorage.setItem('adminSession', JSON.stringify(this.adminSession));
        console.log('%c[Editor] Сессия администратора начата', 'color: #e74c3c; font-weight: bold;');
    }

    checkAdminSession() {
        const stored = sessionStorage.getItem('adminSession');
        if (stored) {
            try {
                const session = JSON.parse(stored);
                if (session.expiresAt > Date.now()) {
                    this.adminSession = session;
                    console.log('[Editor] Активная сессия администратора восстановлена');
                } else {
                    sessionStorage.removeItem('adminSession');
                }
            } catch (e) {
                console.error('[Editor] Ошибка при восстановлении сессии:', e);
            }
        }
    }

    isAdminActive() {
        return this.adminSession && this.adminSession.expiresAt > Date.now();
    }

    showError(message) {
        if (!this.editorError) return;
        this.editorError.textContent = message;
        this.editorError.classList.remove('hidden');
        setTimeout(() => {
            this.editorError.classList.add('hidden');
        }, 3000);
    }

    /* ============================================
       РЕЖИМ РЕДАКТИРОВАНИЯ
       ============================================ */

    enterEditor() {
        if (!this.isAdminActive()) {
            this.showError('Сессия истекла. Пожалуйста, войдите заново');
            return;
        }

        this.isActive = true;
        if (window.cityMap) window.cityMap.isEditing = true;

        if (this.editorPanel) {
            this.editorPanel.classList.remove('hidden');
            if (this.isMobile) {
                this.editorPanel.classList.add('active');
            }
        }
        if (this.editorModeBtn) this.editorModeBtn.style.display = 'none';

        if (this.toolBtns && this.toolBtns[0]) this.selectTool(this.toolBtns[0]);

        this.updateExtraUIByType(this.objectTypeSelect ? this.objectTypeSelect.value : '');

        console.log('%c[Editor] Режим редактирования включен', 'color: #2ecc71; font-weight: bold;');
        this.showNotification('Режим редактирования включен', 'success');
        if (window.cityMap) window.cityMap.render();
    }

    exitEditor() {
        this.isActive = false;
        if (window.cityMap) window.cityMap.isEditing = false;

        if (this.editorPanel) {
            this.editorPanel.classList.add('hidden');
            if (this.isMobile) {
                this.editorPanel.classList.remove('active');
            }
        }
        if (this.editorModeBtn) this.editorModeBtn.style.display = 'block';

        if (window.cityMap) {
            window.cityMap.deselectObject();
            window.cityMap.render();
        }

        this.updateExtraUIByType('');

        console.log('[Editor] Режим редактирования отключен');
        this.showNotification('Режим редактирования отключен');
    }

    /* ============================================
       ИНСТРУМЕНТЫ
       ============================================ */

    selectTool(btn) {
        if (!btn) return;

        this.toolBtns.forEach(b => b.classList.remove('active'));
        btn.classList.add('active');

        this.currentTool = btn.dataset.tool;
        if (window.cityMap) window.cityMap.currentTool = this.currentTool;

        const tool = CONFIG.tools[this.currentTool];
        if (tool && window.cityMap && window.cityMap.canvas) {
            window.cityMap.canvas.style.cursor = tool.cursor;
        }

        if (this.currentTool === 'marker') this.updateExtraUIByType('marker');
        else if (this.currentTool === 'text') this.updateExtraUIByType('text');
        else this.updateExtraUIByType(this.objectTypeSelect ? this.objectTypeSelect.value : '');

        console.log('[Editor] Выбран инструмент:', this.currentTool);
    }

    /* ============================================
       ДЕБАУНС ДЛЯ ОБНОВЛЕНИЙ
       ============================================ */

    debouncedUpdate() {
        if (this._updateDebounceTimer) clearTimeout(this._updateDebounceTimer);
        this._updateDebounceTimer = setTimeout(() => {
            this.updateSelectedObject();
            this._updateDebounceTimer = null;
        }, 150);
    }

    /* ============================================
       РЕДАКТИРОВАНИЕ ОБЪЕКТОВ
       ============================================ */

    clampTextScale(v) {
        const minS = (CONFIG.styles && CONFIG.styles.textObject && CONFIG.styles.textObject.minScale) ? CONFIG.styles.textObject.minScale : 0.2;
        const maxS = (CONFIG.styles && CONFIG.styles.textObject && CONFIG.styles.textObject.maxScale) ? CONFIG.styles.textObject.maxScale : 8;
        const n = Number(v);
        if (Number.isNaN(n)) return 1;
        return Math.max(minS, Math.min(maxS, n));
    }

    normRotationDeg(v) {
        let n = Number(v);
        if (Number.isNaN(n)) n = 0;
        n = n % 360;
        if (n < 0) n += 360;
        return n;
    }

    updateSelectedObject() {
        if (!window.cityMap || !window.cityMap.selectedObject) return;

        const objectId = window.cityMap.selectedObject.id;
        const newType = (this.objectTypeSelect && this.objectTypeSelect.value) ? this.objectTypeSelect.value : window.cityMap.selectedObject.type;

        const updates = {
            name: this.objectNameInput ? this.objectNameInput.value : window.cityMap.selectedObject.name,
            type: newType,
            color: this.objectColorInput ? this.objectColorInput.value : window.cityMap.selectedObject.color,
        };

        if (newType === 'marker') {
            updates.iconId = this.markerIconSelect
                ? (this.markerIconSelect.value || this.currentMarkerIconId)
                : this.currentMarkerIconId;
        } else {
            updates.iconId = undefined;
        }

        if (newType === 'text') {
            updates.text = this.textValueInput ? (this.textValueInput.value || '') : (window.cityMap.selectedObject.text || '');
            updates.rotation = this.textRotationInput ? this.normRotationDeg(this.textRotationInput.value) : (window.cityMap.selectedObject.rotation || 0);
            updates.scale = this.textScaleInput ? this.clampTextScale(this.textScaleInput.value) : (window.cityMap.selectedObject.scale || 1);
        } else {
            updates.text = undefined;
            updates.rotation = undefined;
            updates.scale = undefined;
        }

        window.cityMap.updateObject(objectId, updates);
        this.showNotification('Объект обновлён', 'success');
    }

    deleteSelectedObject() {
        if (!window.cityMap || !window.cityMap.selectedObject) {
            this.showError('Не выбран объект для удаления');
            return;
        }

        if (confirm('Удалить объект "' + (window.cityMap.selectedObject.name || 'Без названия') + '"?')) {
            const objectId = window.cityMap.selectedObject.id;
            window.cityMap.deleteObject(objectId);
            this.clearObjectForm();
            this.showNotification('Объект удалён', 'success');
        }
    }

    clearObjectForm() {
        if (this.objectNameInput) this.objectNameInput.value = '';
        if (this.objectTypeSelect) this.objectTypeSelect.value = '';
        if (this.objectColorInput) this.objectColorInput.value = '#3498db';

        if (this.textValueInput) this.textValueInput.value = '';
        if (this.textRotationInput) this.textRotationInput.value = '0';
        if (this.textScaleInput) this.textScaleInput.value = '1';

        this.updateExtraUIByType('');
    }

    populateObjectForm(object) {
        if (!object) return;

        if (this.objectNameInput) this.objectNameInput.value = object.name || '';
        if (this.objectTypeSelect) this.objectTypeSelect.value = object.type || '';
        if (this.objectColorInput) this.objectColorInput.value = object.color || '#3498db';

        this.updateExtraUIByType(object.type || '');

        if (object.type === 'marker' && this.markerIconSelect) {
            const iconId = object.iconId || this.currentMarkerIconId || 'DOT';
            this.markerIconSelect.value = iconId;
            this.currentMarkerIconId = iconId;
        }

        if (object.type === 'text') {
            if (this.textValueInput) this.textValueInput.value = (object.text != null ? String(object.text) : '');
            if (this.textRotationInput) this.textRotationInput.value = String(object.rotation != null ? object.rotation : 0);
            if (this.textScaleInput) this.textScaleInput.value = String(object.scale != null ? object.scale : 1);
        }
    }

    /* ============================================
       СОХРАНЕНИЕ И ОЧИСТКА
       ============================================ */

    saveChanges() {
        if (!this.isActive) {
            this.showError('Редактор не активен');
            return;
        }

        const saved = window.cityMap ? window.cityMap.saveMapData() : false;
        if (saved) {
            this.showNotification('Синхронизировано для всех', 'success');
            console.log('[Editor] Realtime snapshot sent');
        } else {
            this.showNotification('Ошибка сохранения', 'error');
        }
    }

    clearMap() {
        if (window.cityMap) window.cityMap.clearMapData();
        this.clearObjectForm();
        this.showNotification('Карта очищена', 'warning');
    }

    /* ============================================
       ГОРЯЧИЕ КЛАВИШИ
       ============================================ */

    handleHotkeys(e) {
        if (!this.isActive) return;

        if (e.ctrlKey && e.key === 's') {
            e.preventDefault();
            this.saveChanges();
        } else if (e.key === 'Delete') {
            this.deleteSelectedObject();
        } else if (e.key === 'Escape') {
            if (window.cityMap && window.cityMap.currentPath && window.cityMap.currentPath.length > 0) {
                window.cityMap.currentPath = [];
                window.cityMap.mousePos = null;
                window.cityMap.render();
                this.showNotification('Рисование отменено', 'warning');
            } else {
                if (window.cityMap) window.cityMap.deselectObject();
                this.clearObjectForm();
            }
        }
    }

    /* ============================================
       УВЕДОМЛЕНИЯ
       ============================================ */

    showNotification(message, type = 'info') {
        const notification = document.getElementById('notification');
        if (!notification) return;

        notification.textContent = message;
        notification.className =
            'notification ' +
            (type === 'success' ? 'success' : type === 'error' ? 'error' : type === 'warning' ? 'warning' : '');
        notification.classList.remove('hidden');

        setTimeout(() => {
            notification.classList.add('hidden');
        }, 3000);
    }
}

document.addEventListener('DOMContentLoaded', () => {
    console.log('%c[Editor] Инициализация редактора...', 'color: #e74c3c; font-weight: bold;');
    window.mapEditor = new MapEditor();
});
