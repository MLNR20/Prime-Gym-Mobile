import { useState } from "react";
import { StyleSheet, View } from "react-native";
import { IconButton } from "react-native-paper";
import AddProgramScreen from "../add/AddProgramScreen";
import ProgramDetailsScreen from "../details/ProgramDetailsScreen";
import SearchNavbar from "../../../components/headers/SearchNavbar";
import type { ProgramFormValues } from "../../../components/forms/ProgramForm";
import ProgramListCard from "../../../components/cards/ProgramListCard";
import type { Program } from "../../../models/Program";
import { useProgramsViewModel } from "../../../viewmodels/useProgramsViewModel";
import { palette, themedStyles } from '../../../utils/theme';

type ProgramsScreenProps = {
  onBack: () => void;
};

export default function ProgramsScreen({ onBack }: ProgramsScreenProps) {
  const {
    programs,
    exercisesFor,
    subscribers,
    subscribersFor,
    assignSubscriber,
    query,
    setQuery,
    loading,
    error,
    editingProgram,
    startEditing,
    cancelEditing,
    submitProgram,
    removeProgram,
  } = useProgramsViewModel();
  const [isAdding, setIsAdding] = useState(false);
  const [viewingProgram, setViewingProgram] = useState<Program | null>(null);

  const closeForm = () => {
    setIsAdding(false);
    cancelEditing();
  };

  const handleSubmit = async (values: ProgramFormValues) => {
    await submitProgram(values);
    setIsAdding(false);
  };

  if (isAdding || editingProgram) {
    return (
      <AddProgramScreen
        editingProgram={editingProgram}
        onSubmit={handleSubmit}
        onCancel={closeForm}
      />
    );
  }

  if (viewingProgram) {
    return (
      <ProgramDetailsScreen
        program={viewingProgram}
        exercises={exercisesFor(viewingProgram)}
        assignedSubscribers={subscribersFor(viewingProgram)}
        subscribers={subscribers}
        onAssign={(member) => assignSubscriber(viewingProgram, member)}
        onBack={() => setViewingProgram(null)}
        onEdit={() => {
          setViewingProgram(null);
          startEditing(viewingProgram);
        }}
        onDelete={() => {
          removeProgram(viewingProgram);
          setViewingProgram(null);
        }}
      />
    );
  }

  return (
    <View style={styles.screen}>
      <SearchNavbar
        title="Programs"
        onBack={onBack}
        onAddPress={() => setIsAdding(true)}
        searchPlaceholder="Search programs"
        query={query}
        onQueryChange={setQuery}
      />
      <View style={styles.content}>
        <View style={styles.listWrapper}>
          <ProgramListCard
            programs={programs}
            exerciseCountFor={(program) => exercisesFor(program).length}
            query={query}
            onQueryChange={setQuery}
            loading={loading}
            error={error}
            showSearchBar={false}
            onItemPress={(program) => setViewingProgram(program)}
            renderRight={() => (
              <IconButton icon="chevron-right" size={22} iconColor={palette.iconMuted} style={styles.chevron} />
            )}
          />
        </View>
      </View>
    </View>
  );
}

const styles = themedStyles(() => StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: palette.background,
  },
  content: {
    flex: 1,
    paddingHorizontal: 32,
    paddingTop: 24,
    gap: 12,
  },
  listWrapper: {
    width: "100%",
    flex: 1,
  },
  chevron: {
    margin: 0,
  },
}));
