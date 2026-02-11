/* ============================================
   APP.JS - ГЛАВНЫЙ КОНТРОЛЛЕР
   ============================================ */

class MapApplication {
    constructor() {
        this.map = null;
        this.editor = null;
        this.ui = null;
        this.isMobile = this.detectMobile();

        this.initialize();
    }

    detectMobile() {
        return window.innerWidth <= 768 || /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(navigator.userAgent);
    }

    initialize() {
        console.log('%c[App] Инициализация приложения...', 'color: #f39c12; font-weight: bold;');
        console.log(`%c[App] Тип устройства: ${this.isMobile ? 'Мобильное' : 'Десктоп'}`, 'color: #3498db');

        this.loadTheme();
        this.optimizeForDevice();

        const checkReady = setInterval(() => {
            if (window.cityMap && window.mapEditor) {
                clearInterval(checkReady);

                this.map = window.cityMap;
                this.editor = window.mapEditor;
                this.ui = new UIController(this.isMobile);

                this.setupConnections();
                console.log('%c[App] Приложение готово!', 'color: #2ecc71; font-weight: bold;');
            }
        }, 50);
    }

    optimizeForDevice() {
        if (this.isMobile) {
            // Оптимизация для мобильных
            document.body.style.touchAction = 'none';
            document.documentElement.style.fontSize = '14px';
            
            // Отключение zoom при касании
            const viewportMeta = document.querySelector('meta[name="viewport"]');
            if (viewportMeta) {
                viewportMeta.setAttribute('content', 'width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no, viewport-fit=cover');
            }
        }
    }

    setupConnections() {
        // Показывать свойства выбранного объекта в редакторе
        const originalSelect = this.map.selectObject.bind(this.map);
        this.map.selectObject = (objectId) => {
            originalSelect(objectId);
            if (this.map.selectedObject && this.editor && this.editor.isActive) {
                this.editor.populateObjectForm(this.map.selectedObject);
            }
        };

        // Переключение слоёв
        document.querySelectorAll('.layer-toggle input').forEach(input => {
            input.addEventListener('change', (e) => {
                const layerId = e.target.dataset.layer;
                const enabled = e.target.checked;
                this.map.toggleLayer(layerId, enabled);
            });
        });

        console.log('[App] Соединения установлены');
    }

    /* ============================================
       ТЕМА
       ============================================ */

    loadTheme() {
        const savedTheme = localStorage.getItem('mapTheme') || CONFIG.defaultTheme;
        this.setTheme(savedTheme);
    }

    setTheme(theme) {
        const root = document.documentElement;
        if (theme === 'dark') root.setAttribute('data-theme', 'dark');
        else root.removeAttribute('data-theme');

        localStorage.setItem('mapTheme', theme);
        console.log('[App] Тема установлена:', theme);
    }

    toggleTheme() {
        const currentTheme = document.documentElement.getAttribute('data-theme') || 'light';
        const newTheme = currentTheme === 'dark' ? 'light' : 'dark';
        this.setTheme(newTheme);
        if (this.map) this.map.render();
    }
}

/* ============================================
   UI CONTROLLER
   ============================================ */

class UIController {
    constructor(isMobile = false) {
        this.isMobile = isMobile;
        this.sidebarToggle = document.getElementById('sidebarToggle');
        this.themeToggle = document.getElementById('themeToggle');
        this.sidebar = document.querySelector('.layers-panel');
        this.editorModeBtn = document.getElementById('editorModeBtn');
        this.editorPanel = document.getElementById('editorPanel');

        this.setupEventListeners();
        this.setupResponsive();
        
        if (this.isMobile) {
            this.optimizeForMobile();
        }
    }

    optimizeForMobile() {
        // Закрывать сайдбар по умолчанию на мобильных
        if (this.sidebar) {
            this.sidebar.classList.add('active');
        }
        
        // Добавить overlay для закрытия сайдбара при нажатии вне него
        if (!document.getElementById('sidebarOverlay')) {
            const overlay = document.createElement('div');
            overlay.id = 'sidebarOverlay';
            overlay.className = 'sidebar-overlay';
            overlay.style.cssText = `
                position: fixed;
                top: 0;
                left: 0;
                right: 0;
                bottom: 0;
                background: rgba(0, 0, 0, 0.5);
                display: none;
                z-index: 999;
            `;
            document.body.appendChild(overlay);
            
            overlay.addEventListener('click', () => this.closeSidebar());
        }
    }

    setupEventListeners() {
        if (this.themeToggle) {
            this.themeToggle.addEventListener('click', () => {
                if (window.app) window.app.toggleTheme();
            });
        }

        if (this.sidebarToggle) {
            this.sidebarToggle.addEventListener('click', (e) => {
                e.stopPropagation();
                this.toggleSidebar();
            });
        }

        const canvas = document.getElementById('mapCanvas');
        if (canvas) {
            canvas.addEventListener('click', () => {
                if (this.isMobile) this.closeSidebar();
            });
        }
    }

    setupResponsive() {
        let resizeTimeout;
        window.addEventListener('resize', () => {
            clearTimeout(resizeTimeout);
            resizeTimeout = setTimeout(() => {
                if (window.cityMap) window.cityMap.resizeCanvas();
                
                // Пересчитать мобильный статус
                const wasMobile = this.isMobile;
                this.isMobile = window.innerWidth <= 768;
                
                if (wasMobile !== this.isMobile) {
                    if (this.isMobile) {
                        this.closeSidebar();
                    } else {
                        this.openSidebar();
                    }
                }
            }, 250);
        });
    }

    toggleSidebar() {
        if (!this.sidebar) return;
        
        if (this.isMobile) {
            this.sidebar.classList.toggle('active');
            this.updateSidebarOverlay();
        } else {
            this.sidebar.style.display = this.sidebar.style.display === 'none' ? 'flex' : 'none';
        }
    }

    closeSidebar() {
        if (!this.sidebar) return;
        
        if (this.isMobile) {
            this.sidebar.classList.remove('active');
            this.updateSidebarOverlay();
        } else if (window.innerWidth <= 768) {
            this.sidebar.style.display = 'none';
        }
    }

    openSidebar() {
        if (!this.sidebar) return;
        
        if (this.isMobile) {
            this.sidebar.classList.add('active');
            this.updateSidebarOverlay();
        } else {
            this.sidebar.style.display = 'flex';
        }
    }

    updateSidebarOverlay() {
        const overlay = document.getElementById('sidebarOverlay');
        if (overlay && this.isMobile) {
            overlay.style.display = this.sidebar.classList.contains('active') ? 'block' : 'none';
        }
    }
}

/* ============================================
   ИНИЦИАЛИЗАЦИЯ
   ============================================ */

document.addEventListener('DOMContentLoaded', () => {
    window.app = new MapApplication();
});

window.addEventListener('error', (e) => {
    console.error('[Global Error]', e.error);
});

window.addEventListener('unhandledrejection', (e) => {
    console.error('[Unhandled Rejection]', e.reason);
});

console.log('%c╔════════════════════════════════════╗', 'color: #3498db');
console.log('%c║  Карта города ГВЦРП - v1.0       ║', 'color: #3498db');
console.log('%c║  Система инициализирована        ║', 'color: #2ecc71');
console.log('%c╚════════════════════════════════════╝', 'color: #3498db');
