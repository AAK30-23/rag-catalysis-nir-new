# Кандидаты новых научных источников для корпуса A12+

> Это список кандидатов для независимого тестового корпуса, а не утверждение, что статьи уже добавлены в приложение или включены в blind test. До регистрации источника нужно скачать PDF, проверить доступ и SHA-256, прочитать полный текст и убедиться, что документ не участвовал в прежних настройках.

| Предлагаемый ID | Публикация | DOI / доступ | Релевантность и оговорки |
|---|---|---|---|
| A12 | Arumugam V. K., Mantzaras J. Heterogeneous and Combined Heterogeneous/Homogeneous Combustion Modeling of SOFC Off-Gases. *The Journal of Physical Chemistry A*, 2023, 127(1), 316–328. | [10.1021/acs.jpca.2c07049](https://doi.org/10.1021/acs.jpca.2c07049); открытая версия доступна через [PubMed Central, PMC9841986](https://pmc.ncbi.nlm.nih.gov/articles/PMC9841986/). | Прямо относится к моделированию каталитического и газофазного сжигания SOFC off-gas на Pt. Тематика близка к A09; для holdout нельзя повторять вопросы и конкретные таблицы/рисунки из A09. |
| A13 | Evaluation of monolith catalyst in catalytic combustion of anode off-gas for solid oxide fuel cell system. *Catalysis Today*, 2023, vols. 411–412, art. 114032. | [10.1016/j.cattod.2023.02.009](https://doi.org/10.1016/j.cattod.2023.02.009); издатель указывает open access. | Практический SOFC anode off-gas combustor; Pd/Pt монолиты, H2O, CH4/CO/H2 и масштаб 5 kW. Полезен для условий реактора, но часть результатов относится к CH4. |
| A14 | Kozhukhova A. E., du Preez S. P., Bessarabov D. G. Development of Pt–Co/Al2O3 bimetallic catalyst and its evaluation in catalytic hydrogen combustion reaction. *International Journal of Hydrogen Energy*, 2024, vol. 51, part B, pp. 1079–1096. | [10.1016/j.ijhydene.2023.09.119](https://doi.org/10.1016/j.ijhydene.2023.09.119); [institutional repository PDF](https://repository.nwu.ac.za/items/c9299f85-804e-4791-b65b-9e8a413b6a73). | Первичное исследование Pt–Co/Al2O3 для catalytic hydrogen combustion, включая долговременную стабильность и влияние концентрации H2/скорости потока. Смежное, но не специфичное для SOFC off-gas. |
| A15 | Musavuli K. C. et al. Passive autocatalytic recombination of hydrogen on a Pt/Al2O3-coated metal foam: Experimental evaluation and CFD modelling. *International Journal of Hydrogen Energy*, 2024, vol. 94, pp. 1374–1388. | [10.1016/j.ijhydene.2024.11.116](https://doi.org/10.1016/j.ijhydene.2024.11.116); [institutional repository PDF](https://repository.nwu.ac.za/items/bc2b7225-73a5-4308-afdb-90c149819d1a). | Эксперимент и CFD для Pt/Al2O3 на металлической пене, конверсия H2 и долговременная работа. Применение — пассивная рекомбинация/безопасность, то есть смежный кейс, а не точная модель SOFC afterburner. |
| A16 | Oxidation of Hydrogen Off-gas from a Fuel Cell Using a Microstructured Reactor with Hydrophobic Pt-Al2O3 Catalyst Coating. *Energy Procedia*, 2014, vol. 61, pp. 2854–2857. | [10.1016/j.egypro.2014.12.322](https://doi.org/10.1016/j.egypro.2014.12.322); open access. | Прямой пример каталитического окисления водородного off-gas топливного элемента в микроструктурированном реакторе. Это PEFC, а не SOFC; использовать как смежный источник для H2 off-gas и конструкции микрореактора. |

## Рекомендованный состав независимой выборки

Для первого independent holdout целесообразно в первую очередь включить A12 и A13 (SOFC off-gas), добавить A14 и A15 как смежные исследования catalytic H2 oxidation/recombination и A16 как отдельную fuel-cell off-gas задачу. Группы должны оставаться раздельно размеченными:
- direct SOFC off-gas;
- catalytic H2 combustion/recombination;
- related fuel-cell off-gas.

Нельзя объединять результаты этих групп без оговорки о различиях состава газовой смеси и целевого процесса.

## Что требуется до регистрации источников в приложении

1. Скачать окончательную PDF-версию и проверить соответствие DOI и библиографических данных.
2. Рассчитать SHA-256 исходного файла и внести данные в sources_manifest.csv.
3. Проверить права и условия открытого доступа.
4. Провести аудит текста и страниц, зафиксировать число страниц.
5. Подготовить новые вопросы и gold evidence с ручной проверкой по PDF; не использовать эти вопросы для последующей настройки.
6. После аудита добавить PDF в корпус, построить EvidenceBlocks и зафиксировать новую версию корпуса.
