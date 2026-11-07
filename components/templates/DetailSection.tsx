import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { Divider, Text } from 'react-native-paper';
import { detailsTypography } from '../styles/detailsTypography';
import { palette, themedStyles } from '../../utils/theme';

export type DetailRowData = {
    label: string;
    value: string;
    /** Spans both columns, for long text such as notes or a list of names. */
    fullWidth?: boolean;
};

type DetailSectionProps = {
    title: string;
    description: string;
    rows: DetailRowData[];
    /** Rendered at the top of the card, above the title (e.g. a DetailsHeader). */
    header?: ReactNode;
};

function DetailRow({ label, value, fullWidth }: DetailRowData) {
    return (
        <View style={[styles.row, fullWidth && styles.rowFull]}>
            <Text style={styles.rowLabel}>{label}</Text>
            <Text style={styles.rowValue}>{value}</Text>
        </View>
    );
}

// An hr followed by a bordered card: bold title, short description, then the fields in two columns.
// Shared by every details screen.
export default function DetailSection({ title, description, rows, header }: DetailSectionProps) {
    return (
        <View>
            <Divider style={styles.divider} />
            <View style={styles.card}>
                {header}
                {!!header && <Divider style={styles.headerDivider} />}
                <View style={styles.cardHeader}>
                    <Text style={styles.title}>{title}</Text>
                    <Text style={styles.description}>{description}</Text>
                </View>
                {rows.map((row) => (
                    <DetailRow key={row.label} {...row} />
                ))}
            </View>
        </View>
    );
}

const styles = themedStyles(() => StyleSheet.create({
    divider: {
        backgroundColor: palette.border,
    },
    headerDivider: {
        width: '100%',
        backgroundColor: palette.border,
    },
    card: {
        flexDirection: 'row',
        flexWrap: 'wrap',
        rowGap: 16,
        marginTop: 16,
        borderWidth: 2,
        borderColor: palette.border,
        borderRadius: 12,
        padding: 16,
    },
    cardHeader: {
        width: '100%',
        gap: 2,
    },
    title: {
        color: palette.text,
        ...detailsTypography.sectionTitle,
    },
    description: {
        color: palette.muted,
        ...detailsTypography.sectionDescription,
    },
    row: {
        width: '50%',
        gap: 8,
        paddingRight: 8,
    },
    rowFull: {
        width: '100%',
    },
    rowLabel: {
        color: palette.muted,
        ...detailsTypography.label,
    },
    rowValue: {
        color: palette.text,
        ...detailsTypography.value,
    },
}));
