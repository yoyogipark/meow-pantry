import { PageHeader } from '../components/PageHeader';
import { Editor } from './Editor';
import { EmptyCard } from './EmptyCard';
import { Home } from './Home';
import { notebook } from './parts';
import type { FormShell, ProfileActions, ProfileScreen } from './types';
import { WeightHistory } from './WeightHistory';
import { WeightSheet } from './WeightSheet';

function Screen({ screen, shell, actions }: { screen: ProfileScreen; shell: FormShell; actions: ProfileActions }) {
  switch (screen.kind) {
    case 'blank': return <div id="profileContent" />;
    case 'empty': return <div id="profileContent"><EmptyCard onCreate={actions.create} /></div>;
    case 'home': return (
      <Home key={screen.home.catId} view={screen.home} actions={actions}>
        {screen.weightSheet && <WeightSheet key={screen.weightSheet.key} view={screen.weightSheet} shell={shell} actions={actions} />}
      </Home>
    );
    case 'editor': return <Editor key={screen.editor.key} view={screen.editor} shell={shell} actions={actions} />;
    case 'history': return <WeightHistory view={screen.history} actions={actions} />;
    // 单独的 key：旧代码往里面写的内容不会和 React 的混在一起
    case 'medical': return <div id="profileContent" key="medical" />;
  }
}

export function ProfilePage(props: { screen: ProfileScreen; shell: FormShell; actions: ProfileActions }) {
  return (
    <>
      <PageHeader title="猫咪档案" subtitle="记录每一点成长">{notebook}</PageHeader>
      <Screen {...props} />
    </>
  );
}
