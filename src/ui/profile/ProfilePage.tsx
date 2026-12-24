import { PageHeader } from '../components/PageHeader';
import { MedicalDetail } from '../medical/Detail';
import { MedicalEditor } from '../medical/Editor';
import { MedicalHistory } from '../medical/History';
import type { MedicalActions, Money } from '../medical/types';
import { Editor } from './Editor';
import { EmptyCard } from './EmptyCard';
import { Home } from './Home';
import { notebook } from './parts';
import type { FormShell, ProfileActions, ProfileScreen } from './types';
import { WeightHistory } from './WeightHistory';
import { WeightSheet } from './WeightSheet';

interface Props { screen: ProfileScreen; shell: FormShell; actions: ProfileActions; medical: { actions: MedicalActions; money: Money } }

function Screen({ screen, shell, actions, medical }: Props) {
  switch (screen.kind) {
    case 'blank': return <div id="profileContent" />;
    case 'empty': return <div id="profileContent"><EmptyCard onCreate={actions.create} /></div>;
    case 'home': return (
      <Home key={screen.home.catId} view={screen.home} actions={actions} medical={medical.actions}>
        {screen.weightSheet && <WeightSheet key={screen.weightSheet.key} view={screen.weightSheet} shell={shell} actions={actions} />}
      </Home>
    );
    case 'editor': return <Editor key={screen.editor.key} view={screen.editor} shell={shell} actions={actions} />;
    case 'history': return <WeightHistory view={screen.history} actions={actions} />;
    case 'medical-history': return <MedicalHistory view={screen.history} actions={medical.actions} onHome={actions.goHome} />;
    case 'medical-detail': return <MedicalDetail view={screen.detail} shell={shell} actions={medical.actions} />;
    case 'medical-edit': return <MedicalEditor key={screen.editor.key} view={screen.editor} money={medical.money} shell={shell} actions={medical.actions} />;
  }
}

export function ProfilePage(props: Props) {
  return (
    <>
      <PageHeader title="猫咪档案" subtitle="记录每一点成长">{notebook}</PageHeader>
      <Screen {...props} />
    </>
  );
}
