import { ScrollView, StyleSheet, View } from 'react-native';
import ExerciseForm, { type ExerciseFormValues } from '../../../components/forms/ExerciseForm';
import DetailsNavbar from '../../../components/headers/DetailsNavbar';
import type { Exercise } from '../../../models/Exercise';
import type { Program } from '../../../models/Program';
import { palette, themedStyles } from '../../../utils/theme';

type AddExerciseScreenProps = {
    editingExercise: Exercise | null;
    programs: Program[];
    onSubmit: (values: ExerciseFormValues) => void;
    onCancel: () => void;
};

export default function AddExerciseScreen({ editingExercise, programs, onSubmit, onCancel }: AddExerciseScreenProps) {
    return (
        <View style={styles.screen}>
            <DetailsNavbar title={editingExercise ? 'Edit Exercise' : 'Add Exercise'} onBack={onCancel} bordered={false} />
            <ScrollView contentContainerStyle={styles.content}>
                <ExerciseForm editingExercise={editingExercise} programs={programs} onSubmit={onSubmit} onCancel={onCancel} />
            </ScrollView>
        </View>
    );
}

const styles = themedStyles(() => StyleSheet.create({
    screen: {
        flex: 1,
        backgroundColor: palette.background,
    },
    content: {
        paddingHorizontal: 32,
        paddingVertical: 24,
    },
}));
