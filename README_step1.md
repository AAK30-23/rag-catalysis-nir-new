# Шаг 1–2: корпус и тестовый датасет RAG

Файл `evaluation_dataset.json` содержит 15 тест-кейсов в формате чернового benchmark v0.1. Список источников находится внутри файла и дублируется в `sources_manifest.csv`.

## Важные оговорки

1. Предметная область сужена до каталитического окисления/сжигания водорода и близких задач по отходящим газам SOFC.
2. A01–A03 — наиболее близкие источники к исходной теме НИР. A04 — обзор. A05–A08 — смежные задачи, где H2 используется для каталитического подогрева/совместного сжигания VOC. Все 8 источников представлены хотя бы в одном тест-кейсе, однако A05, A07 и A08 объединены в один межстатейный кейс.
3. `source_location` сейчас указывает таблицу, рисунок, подпись или раздел, а не страницу PDF. После загрузки локальных PDF страницы будут добавлены.
4. Это **черновой датасет**: перед заморозкой нужно скачать PDF, сверить эталонные значения визуально с таблицами/рисунками и записать страницы. Особенно важно проверить подписи рисунков и значения, извлекаемые по графикам.
5. В коде оценки нельзя считать только совпадение итогового ответа. Отдельно нужно проверять, попал ли в контекст правильный источник/фрагмент и сохранились ли единицы и условия эксперимента.

## Источники

- A01: Arzac et al. (2016), *Monolithic supports based on biomorphic SiC for the catalytic combustion of hydrogen*. https://pubs.rsc.org/en/content/articlehtml/2016/ra/c6ra09127j
- A02: *Effect of the Active Metal on the NOx Formation during Catalytic Combustion of Ammonia SOFC Off-Gas* (2022). https://www.mdpi.com/2073-4344/12/10/1186
- A03: *Effect of the Catalyst Support on the NOx Formation During Combustion of NH3 SOFC Off-Gas* (2025). https://www.mdpi.com/2073-4344/15/3/196
- A04: Kozhukhova et al. (2021), *Catalytic Hydrogen Combustion for Domestic and Safety Applications: A Critical Review of Catalyst Materials and Technologies*. https://www.mdpi.com/1996-1073/14/16/4897
- A05: *Facile Abatement of Oxygenated Volatile Organic Compounds via Hydrogen Co-Combustion over Pd/Al2O3 Catalyst as Onsite Heating Source* (2024). https://www.mdpi.com/2073-4344/14/6/372
- A06: Ullah et al. (2024), *Hydrogen Co-Combustion of Aromatic Volatile Organic Compounds over Pd/Al2O3 Catalyst*. https://www.mdpi.com/2073-4344/14/9/563
- A07: *Hydrogen-Ignited-Methanol Catalytic Co-Combustion of Aromatic Volatile Organic Compounds over PdPt/Al2O3 Bimetallic Catalyst* (2024). https://www.mdpi.com/2073-4344/14/9/637
- A08: *A Highly Efficient Catalytic Co-Combustion of Aromatic and Oxygenated VOCs via H2-Driven Onsite Heating* (2024). https://www.mdpi.com/2073-4344/14/10/729
