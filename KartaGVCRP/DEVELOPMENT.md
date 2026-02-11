# Требования к серверу (опционально)

Если вы решите использовать серверное хранилище вместо localStorage, вот пример реализации на Node.js/Express:

```javascript
// server.js
const express = require('express');
const cors = require('cors');
const fs = require('fs');
const path = require('path');

const app = express();
app.use(cors());
app.use(express.json({ limit: '50mb' }));
app.use(express.static('.'));

const dataFile = path.join(__dirname, 'map-data.json');

// Загрузка данных
app.get('/api/map/load', (req, res) => {
    try {
        const data = fs.readFileSync(dataFile, 'utf8');
        res.json(JSON.parse(data || '{"objects":[]}'));
    } catch (e) {
        res.json({ objects: [] });
    }
});

// Сохранение данных
app.post('/api/map/save', (req, res) => {
    try {
        fs.writeFileSync(dataFile, JSON.stringify(req.body, null, 2));
        res.json({ success: true });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

app.listen(3000, () => {
    console.log('Server running on http://localhost:3000');
});
```

Установка зависимостей:
```bash
npm install express cors
node server.js
```

# Git конфигурация

Создайте `.gitignore`:
```
node_modules/
.DS_Store
*.log
map-data.json
.env
```

# Деплой на GitHub Pages

Так как это статическое приложение, вы можете разместить его на GitHub Pages:

1. Создайте репозиторий на GitHub
2. Загрузите файлы проекта
3. Перейдите в Settings → Pages
4. Выберите ветку `main` и папку `/root`
5. Сайт будет доступен по адресу: `https://yourusername.github.io/KartaGVCRP`

# Расширения и улучшения

## Планируемые функции
- [ ] Импорт/экспорт данных в JSON
- [ ] Экспорт карты в PNG/SVG
- [ ] История изменений (undo/redo)
- [ ] Совместное редактирование в реальном времени
- [ ] Мобильное приложение (React Native)
- [ ] Синхронизация с картографическими данными (OpenStreetMap)
- [ ] Интеграция с 3D визуализацией (Three.js)
- [ ] Поиск по объектам
- [ ] Фильтрация и сортировка

## Оптимизации производительности
- Использование WebGL вместо Canvas2D для больших карт
- Кластеризация маркеров
- Виртуализация для тысяч объектов
- Использование Web Workers для обработки данных

# API Reference

## Класс CityMap

### Методы
```javascript
map.addObject(object)           // Добавить объект
map.updateObject(id, updates)   // Обновить объект
map.deleteObject(id)            // Удалить объект
map.selectObject(id)            // Выделить объект
map.deselectObject()            // Снять выделение
map.toggleLayer(id, enabled)    // Переключить слой
map.zoom/pan(dx, dy)            // Управление видом
map.saveMapData()               // Сохранить в хранилище
map.loadMapData()               // Загрузить из хранилища
map.render()                    // Перерисовать карту
```

## Класс MapEditor

### Методы
```javascript
editor.enterEditor()            // Включить режим редактирования
editor.exitEditor()             // Отключить режим редактирования
editor.selectTool(btn)          // Выбрать инструмент
editor.saveChanges()            // Сохранить изменения
editor.showNotification(msg)    // Показать уведомление
```

## События

### Canvas events
```javascript
// Добавить слушателя
cityMap.canvas.addEventListener('zoom', (e) => {
    console.log('Текущий масштаб:', e.zoom);
});
```
