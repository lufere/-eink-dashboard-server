export const TASK_MAPPINGS = {
	dishes: 'Lavar platos',
	supplements: 'Restock suplementos',
	'dish-soap': 'Rellenar jabon platos',
	'refill-ice': 'Rellenar cubos hielo',
	'prepare-icecream': 'Preparar nieve',
	'clean-drinks': 'Limpiar mesa bebidas',
	'refill-protein': 'Rellenar porciones proteina',
	'clean-sink': 'Limpiar lavaplatos',
};

export type taskMappingKey = keyof typeof TASK_MAPPINGS;
