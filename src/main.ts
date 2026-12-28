// js/bundle.js 的入口。index.html 在 utils.js 之后、domain.js 之前加载它。

import { installConfirm } from './legacy/confirm';
import { installDaily } from './legacy/daily';
import { installFeedForm } from './legacy/feed-form';
import { installFlavorOpen } from './legacy/flavor-open';
import { installForecast } from './legacy/forecast';
import { installHistory } from './legacy/history';
import { installFirstItem } from './legacy/first-item';
import { installLeftSheet } from './legacy/left-sheet';
import { installLightbox } from './legacy/lightbox';
import { installMedicalMerge } from './legacy/medical-merge';
import { installRestoreProgress } from './legacy/restore-progress';
import { installNavigation } from './legacy/navigation';
import { installPantry } from './legacy/pantry';
import { installProfile } from './legacy/profile';
import { installSettings } from './legacy/settings';
import { installStats } from './legacy/stats';
import { installStockForm } from './legacy/stock-form';

installForecast();
installNavigation();
installConfirm();
installRestoreProgress();
installMedicalMerge();
installFlavorOpen();
installLeftSheet();
installFirstItem();
installHistory();
installLightbox();
installSettings();
installStats();
installDaily();
installFeedForm();
installPantry();
installStockForm();
installProfile();
