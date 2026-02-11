/* ============================================
   CONFIG.JS - КОНФИГУРАЦИЯ ПРИЛОЖЕНИЯ
   ============================================ */

const CONFIG = {
    admin: {
        password: 'admin123', // ИЗМЕНИ НА РЕАЛЬНЫЙ!
        sessionDuration: 3600000,
    },

    realtime: {
        enabled: true,
        wsPath: '/ws',
        apiStateUrl: '/api/state',
        reconnectMs: 1000,
        maxReconnectMs: 8000,
    },

    storage: {
        type: 'realtime',
        key: 'kartaGVCRP_mapData',
    },

    map: {
        width: window.innerWidth,
        height: window.innerHeight,
        zoomMin: 0.5,
        zoomMax: 5,
        zoomDefault: 1,
        panSpeed: 0.1,
        gridSize: 20,
        enableSnapping: true,
    },

    styles: {
        buildings: {
            residential: '#9b59b6',
            government: '#34495e',
            healthcare: '#e74c3c',
            police: '#2980b9',
            business: '#f39c12',
        },

        lines: {
            street: '#7f8c8d',
            border: '#95a5a6',
            selected: '#3498db',
            width: 3,
            selectedWidth: 4,
        },

        editor: {
            selection: '#3498db',
            selectionAlpha: 0.2,
            grid: '#ecf0f1',
            gridAlpha: 0.1,
            hoverAlpha: 0.3,
        },

        text: {
            primary: '#2c3e50',
            secondary: '#7f8c8d',
            light: '#ecf0f1',
            size: 12,
            fontFamily: '-apple-system, BlinkMacSystemFont, Segoe UI, Roboto, sans-serif',
        },

        textObject: {
            defaultText: 'Текст',
            baseFontSize: 22,
            minScale: 0.2,
            maxScale: 8,
        },

        districts: {
            defaultAlpha: 0.15,
            hoverAlpha: 0.25,
            selectedAlpha: 0.35,
        },
    },

    objectTypes: {
        street: { name: 'Улица', icon: '🛣️' },
        residential: { name: 'Жилой дом', icon: '🏠' },
        government: { name: 'Государственное учреждение', icon: '🏛️' },
        healthcare: { name: 'Медицинское учреждение', icon: '🏥' },
        police: { name: 'Полиция', icon: '🚔' },
        business: { name: 'Бизнес', icon: '🏢' },
        district: { name: 'Район', icon: '📍' },
        marker: { name: 'Маркер', icon: '📌' },
        text: { name: 'Текст', icon: '🔤' },
    },

    layers: {
        boundaries: { name: 'Границы', enabled: true, zIndex: 0 },

        street: { name: 'Улицы', enabled: true, zIndex: 1 },
        'street-names': { name: 'Названия улиц', enabled: false, zIndex: 2 },

        district: { name: 'Районы', enabled: false, zIndex: 0 },

        'house-numbers': { name: 'Номера домов', enabled: false, zIndex: 3 },

        residential: { name: 'Жилые дома', enabled: true, zIndex: 4 },
        government: { name: 'Государственные учреждения', enabled: true, zIndex: 4 },
        healthcare: { name: 'Медицинские учреждения', enabled: true, zIndex: 4 },
        police: { name: 'Полиция', enabled: true, zIndex: 4 },
        business: { name: 'Бизнес', enabled: true, zIndex: 4 },

        markers: { name: 'Маркеры', enabled: true, zIndex: 5 },
        texts: { name: 'Тексты', enabled: true, zIndex: 6 },
    },

    tools: {
        pointer: { name: 'Выбор', cursor: 'pointer' },
        street: { name: 'Рисовать улицу', cursor: 'crosshair' },
        marker: { name: 'Добавить маркер', cursor: 'cell' },
        district: { name: 'Выделить район', cursor: 'crosshair' },
        text: { name: 'Добавить текст', cursor: 'text' },
    },

    markers: {
        size: 40,
        strokeWidth: 2,
        selectedStrokeWidth: 3,
    },

    markerIcons: [
        { id: 'STANDART', name: 'STANDART', src: './IconPack/STANDART.png' },
        { id: 'DOT', name: 'DOT', src: './IconPack/DOT.png' },
        { id: 'FIRE', name: 'FIRE', src: './IconPack/FIRE.png' },
        { id: 'WSP', name: 'WSP', src: './IconPack/WSP.png' },
        { id: 'OCSO', name: 'OCSO', src: './IconPack/OCSO.png' },
        { id: 'Medic', name: 'Medic', src: './IconPack/Medic.png' },
        { id: 'TownHall', name: 'TownHall', src: './IconPack/TownHall.png' },
    ],

    markerDefaults: {
        iconId: 'STANDART',
    },

    animations: {
        duration: 300,
        easing: 'cubic-bezier(0.25, 0.46, 0.45, 0.94)',
    },

    hotkeys: {
        save: 'Ctrl+S',
        delete: 'Delete',
        deselect: 'Escape',
        undo: 'Ctrl+Z',
        redo: 'Ctrl+Y',
    },

    defaultTheme: 'light',

    defaultMapData: {
        version: '1.0',
        objects: [],
        metadata: {
            createdAt: new Date().toISOString(),
            lastUpdated: new Date().toISOString(),
        },
    },

    performance: {
        bgMaxBitmapSize: 8192,
        bgLowScale: 0.35,
        bgHighScale: 1.0,
        interactionStopMs: 130,
        rasterZoomStep: 0.12,
        rasterExtra: 1.05,
        rasterZoomMax: 5,
    },

    background: {
        url: './ГуглКартаGVCRP.svg',
        x: 0,
        y: 0,
        scale: 1,
        alpha: 1,
        enabled: true,
        width: null,
        height: null,
        offsetX: 0,
        offsetY: 0,
        fitOnLoad: true,
        centerOnLoad: true,
        padding: 40,
    },
};

CONFIG.performance.rasterZoomMax = CONFIG.map.zoomMax;

console.log('%c[CONFIG] Конфигурация загружена', 'color: #2ecc71; font-weight: bold;');