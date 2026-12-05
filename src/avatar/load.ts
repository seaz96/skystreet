import * as THREE from 'three';
import { AvatarFiles, type AvatarSource } from './files.ts';
import { AvatarModel } from './model.ts';
import { disposeModels } from './resources.ts';

const MESHOPT_EXTENSIONS = [ 'EXT_meshopt_compression', 'KHR_meshopt_compression' ];

interface GltfMetadata {
	buffers?: { uri?: string }[];
	images?: { uri?: string }[];
	extensionsUsed?: string[];
}

function readGlbMetadata( data: ArrayBuffer ): GltfMetadata {

	const jsonStart = 20;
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
	return json as GltfMetadata;

}

function validateResources( { buffers = [], images = [], extensionsUsed = [] }: GltfMetadata, files?: AvatarFiles ) {

	for ( const { uri } of [ ...buffers, ...images ] ) {

		if ( ! uri || uri.startsWith( 'data:' ) ) continue;
		if ( ! files ) throw new Error( 'Текстуры и буферы должны быть встроены в GLB. Внешние файлы не поддерживаются.' );
		files.find( uri );

	}
	return { usesMeshopt: MESHOPT_EXTENSIONS.some( ( extension ) => extensionsUsed.includes( extension ) ) };

}

export function validateGlb( data: ArrayBuffer ) {

	return validateResources( readGlbMetadata( data ) );

}

function readGltf( data: ArrayBuffer ) {

	let json: GltfMetadata & { asset?: { version?: string } };
	try {

		json = JSON.parse( new TextDecoder().decode( data ).replace( /^\uFEFF/, '' ) );

	} catch ( error ) {

		throw new Error( 'Файл не является GLB 2.0 или glTF 2.0.', { cause: error } );

	}
	if ( ! json || json.asset?.version !== '2.0' ) throw new Error( 'Нужна модель glTF 2.0.' );
	return json;

}

export async function loadAvatar(
	blob: Blob, eyeHeight: number,
	{ resources = [], path = 'model.gltf' }: Pick<AvatarSource, 'resources' | 'path'> = {},
) {

	const data = await blob.arrayBuffer();
	const binary = data.byteLength >= 4 && new DataView( data ).getUint32( 0, true ) === 0x46546c67;
	const metadata = binary ? readGlbMetadata( data ) : readGltf( data );
	const files = new AvatarFiles( resources, path );
	try {

		const { usesMeshopt } = validateResources( metadata, files );
		const [ { GLTFLoader }, meshopt ] = await Promise.all( [
			import( 'three/addons/loaders/GLTFLoader.js' ),
			usesMeshopt ? import( 'meshoptimizer/decoder' ) : null,
		] );
		const manager = new THREE.LoadingManager().setURLModifier( ( url ) => files.resolve( url ) );
		const loader = new GLTFLoader( manager );
		if ( meshopt ) {

			if ( ! meshopt.MeshoptDecoder.supported ) throw new Error( 'Для моделей Meshopt нужен браузер с поддержкой WebAssembly.' );
			loader.setMeshoptDecoder( meshopt.MeshoptDecoder );

		}
		const { scene, scenes } = await loader.parseAsync( binary ? data : JSON.stringify( metadata ), '' );
		try {

			// Keep descendants attached to their original transforms.
			scene.traverse( ( node ) => {

				if ( node instanceof THREE.Light ) node.layers.disableAll();

			} );
			return new AvatarModel( scene, eyeHeight );

		} catch ( error ) {

			disposeModels( ...scenes );
			throw error;

		}

	} finally {

		files.dispose();

	}

}
