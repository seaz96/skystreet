export interface AvatarResource {
	path: string;
	blob: Blob;
}

export interface AvatarSource {
	name: string;
	blob: Blob;
	path?: string;
	resources?: AvatarResource[];
}

export function selectAvatarFiles( files: readonly File[] ): AvatarSource {

	const models = files.filter( ( file ) => /\.(glb|gltf)$/i.test( file.name ) );
	if ( models.length !== 1 ) throw new Error( 'Выберите одну модель .glb или .gltf вместе с её файлами .bin и текстурами.' );
	const model = models[ 0 ];
	return {
		name: model.name,
		blob: model,
		path: model.webkitRelativePath || model.name,
		resources: files.filter( ( file ) => file !== model ).map( ( file ) => ( {
			path: file.webkitRelativePath || file.name,
			blob: file,
		} ) ),
	};

}

export class AvatarFiles {

	private base: URL;
	private files = new Map<string, Blob>();
	private byName = new Map<string, Blob | null>();
	private urls = new Map<Blob, string>();

	constructor( resources: readonly AvatarResource[], modelPath: string ) {

		const root = new URL( 'https://avatar.invalid/' );
		const fileUrl = ( path: string ) => new URL( path.replaceAll( '\\', '/' ).split( '/' ).map( encodeURIComponent ).join( '/' ), root );
		this.base = fileUrl( modelPath );
		for ( const { path, blob } of resources ) {

			const url = fileUrl( path );
			const key = decodeURIComponent( url.pathname );
			if ( this.files.has( key ) ) throw new Error( `Несколько файлов с путём «${path}».` );
			this.files.set( key, blob );
			const name = decodeURIComponent( url.pathname.split( '/' ).at( - 1 )! );
			this.byName.set( name, this.byName.has( name ) ? null : blob );

		}

	}

	find( uri: string ) {

		const url = new URL( uri.replaceAll( '\\', '/' ), this.base );
		if ( url.origin !== this.base.origin ) throw new Error( 'Выберите локальные файлы модели вместо внешних ссылок.' );
		const name = decodeURIComponent( url.pathname.split( '/' ).at( - 1 )! );
		const blob = this.files.get( decodeURIComponent( url.pathname ) ) ?? this.byName.get( name );
		if ( ! blob ) throw new Error( `Не найден однозначный файл «${uri}». Выберите .gltf вместе с .bin и текстурами или папку модели.` );
		return blob;

	}

	resolve( uri: string ) {

		if ( /^(blob:|data:)/.test( uri ) ) return uri;
		const blob = this.find( uri );
		let url = this.urls.get( blob );
		if ( ! url ) {

			url = URL.createObjectURL( blob );
			this.urls.set( blob, url );

		}
		return url;

	}

	dispose() {

		for ( const url of this.urls.values() ) URL.revokeObjectURL( url );
		this.urls.clear();

	}

}
