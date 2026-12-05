import * as THREE from 'three';
import { AvatarModel } from './model.ts';
import { collectModelResources, disposeModels } from './resources.ts';

const MAX_AVATAR_BYTES = 32 * 1024 * 1024;
const FILE_SIZE_ERROR = 'Максимальный размер модели — 32 МБ.';

interface GlbMetadata {
	buffers?: { uri?: string }[];
	images?: { uri?: string }[];
	nodes?: { mesh?: number }[];
	skins?: { joints: number[] }[];
	accessors?: { count: number }[];
	meshes?: { primitives?: { attributes?: { POSITION?: number }; indices?: number }[] }[];
}

function readMetadata( data: ArrayBuffer ): GlbMetadata {

	const jsonStart = 20;
	if ( data.byteLength > MAX_AVATAR_BYTES ) throw new Error( FILE_SIZE_ERROR );
	if ( data.byteLength < jsonStart ) throw new Error( 'Файл не является GLB 2.0.' );
	const view = new DataView( data );
	const magic = view.getUint32( 0, true );
	const version = view.getUint32( 4, true );
	const fileLength = view.getUint32( 8, true );
	const jsonLength = view.getUint32( 12, true );
	const chunkType = view.getUint32( 16, true );
	if ( magic !== 0x46546c67 || version !== 2 || fileLength !== data.byteLength || chunkType !== 0x4e4f534a ) {

		throw new Error( 'Файл не является GLB 2.0.' );

	}
	if ( jsonLength > data.byteLength - jsonStart || jsonLength % 4 !== 0 ) throw new Error( 'Повреждён заголовок GLB.' );
	let json: unknown;
	try {

		json = JSON.parse( new TextDecoder().decode( new Uint8Array( data, jsonStart, jsonLength ) ) );

	} catch ( error ) {

		throw new Error( 'Повреждены метаданные GLB.', { cause: error } );

	}
	if ( ! json || typeof json !== 'object' || Array.isArray( json ) ) throw new Error( 'Повреждены метаданные GLB.' );
	return json as GlbMetadata;

}

function validateMeshBudget( { meshes = [], nodes = [], accessors = [] }: GlbMetadata ) {

	const count = ( index: number | undefined, fallback = 0 ) => {

		const accessor = index === undefined ? undefined : accessors[ index ];
		if ( ! accessor ) return fallback;
		if ( ! Number.isSafeInteger( accessor.count ) || accessor.count < 0 ) throw new Error( 'Некорректное число элементов меша GLB.' );
		return accessor.count;

	};

	const costs = meshes.map( ( { primitives = [] } ) => {

		let vertices = 0;
		let triangles = 0;
		for ( const primitive of primitives ) {

			const positions = count( primitive.attributes?.POSITION );
			vertices += positions;
			triangles += count( primitive.indices, positions ) / 3;

		}
		return { vertices, triangles, parts: primitives.length };

	} );

	// Repeated instances also consume draw calls and skinning work.
	const instances = nodes.flatMap( ( { mesh } ) => mesh === undefined ? [] : [ mesh ] );
	let vertices = 0;
	let triangles = 0;
	let parts = 0;
	for ( const cost of instances.length ? instances.map( ( mesh ) => costs[ mesh ] ) : costs ) {

		if ( ! cost ) continue;
		vertices += cost.vertices;
		triangles += cost.triangles;
		parts += cost.parts;

	}
	if ( vertices > 250_000 || triangles > 150_000 || parts > 64 ) throw new Error( 'Модель слишком тяжёлая: максимум 250 000 вершин, 150 000 треугольников и 64 части.' );

}

export function validateGlb( data: ArrayBuffer ) {

	const metadata = readMetadata( data );
	const { buffers = [], images = [], nodes = [], skins = [] } = metadata;
	for ( const { uri } of [ ...buffers, ...images ] ) {

		if ( uri && ! uri.startsWith( 'data:' ) ) throw new Error( 'Текстуры и буферы должны быть встроены в GLB. Внешние файлы не поддерживаются.' );

	}
	if ( nodes.length > 512 || skins.some( ( { joints } ) => joints.length > 256 ) ) {

		throw new Error( 'Слишком сложный скелет: максимум 512 узлов и 256 костей на skin.' );

	}
	validateMeshBudget( metadata );

}

function validateTextureBudget( scene: THREE.Group ) {

	let pixels = 0;
	for ( const texture of collectModelResources( [ scene ] ).textures ) {

		const image = texture.image as { width?: number; height?: number } | undefined;
		const width = image?.width || 0;
		const height = image?.height || 0;
		pixels += width * height;
		if ( Math.max( width, height ) > 4096 || pixels > 32 * 1024 * 1024 ) {

			throw new Error( 'Слишком большие текстуры: максимум 4096 × 4096 и 32 млн пикселей суммарно.' );

		}

	}

}

export async function loadAvatar( blob: Blob, eyeHeight: number ) {

	if ( blob.size > MAX_AVATAR_BYTES ) throw new Error( FILE_SIZE_ERROR );
	const data = await blob.arrayBuffer();
	validateGlb( data );
	const { GLTFLoader } = await import( 'three/addons/loaders/GLTFLoader.js' );
	const manager = new THREE.LoadingManager();
	manager.setURLModifier( ( url ) => {

		if ( ! /^(blob:|data:)/.test( url ) ) throw new Error( 'Внешние ресурсы GLB не поддерживаются.' );
		return url;

	} );
	const { scene, scenes } = await new GLTFLoader( manager ).parseAsync( data, '' );
	try {

		validateTextureBudget( scene );
		// Keep descendants attached to their original transforms.
		scene.traverse( ( node ) => {

			if ( node instanceof THREE.Light ) node.layers.disableAll();

		} );
		return new AvatarModel( scene, eyeHeight );

	} catch ( error ) {

		disposeModels( ...scenes );
		throw error;

	}

}
