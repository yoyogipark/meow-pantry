// js/bundle.js 的入口。index.html 在 utils.js 之后、domain.js 之前加载它。

import { installDaily } from './legacy/daily';
import { installFeedForm } from './legacy/feed-form';
import { installForecast } from './legacy/forecast';
import { installPantry } from './legacy/pantry';
import { installProfile } from './legacy/profile';
import { installSettings } from './legacy/settings';
import { installStats } from './legacy/stats';
import { installStockForm } from './legacy/stock-form';

installForecast();
installSettings();
installStats();
installDaily();
installFeedForm();
installPantry();
installStockForm();
installProfile();
