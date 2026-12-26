import { ScrollView } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import LabelHeader from '../../../components/headers/LabelHeader';
import WelcomeCard from '../../../components/cards/WelcomeCard';
import QuickActionsGrid from '../../../components/cards/QuickActionsGrid';
import RecentActivityCard from '../../../components/cards/RecentActivityCard';
import { dashboardScreenStyles } from '../../../components/styles/commonStyles';

export default function DashboardScreen() {
    const navigation = useNavigation();

    const navigateToManage = (section: string) => (navigation.navigate as (name: string, params: object) => void)('Manage', { section });

    const handleQuickAction = (key: string) => {
        if (key === 'attendance') {
            navigateToManage('attendance');
        }
        if (key === 'members') {
            navigateToManage('subscribers');
        }
        if (key === 'exercise') {
            navigateToManage('exercises');
        }
        if (key === 'finance') {
            navigateToManage('finance');
        }
        if (key === 'reports') {
            navigateToManage('reports');
        }
        if (key === 'equipment') {
            navigateToManage('equipment');
        }
        if (key === 'contacts') {
            navigateToManage('contacts');
        }
        if (key === 'lockers') {
            navigateToManage('lockerKeys');
        }
    };

    return (
        <ScrollView style={dashboardScreenStyles.scrollView} contentContainerStyle={dashboardScreenStyles.content}>
            <LabelHeader label="Dashboard" onPress={() => {}} />
            <WelcomeCard membershipId="00123" />
            <QuickActionsGrid onPress={handleQuickAction} />
            <RecentActivityCard />
        </ScrollView>
    );
}
