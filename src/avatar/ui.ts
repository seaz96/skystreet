import type * as THREE from 'three';
import { selectAvatarFiles } from './files.ts';
import { loadAvatar } from './load.ts';
import type { AvatarFrame, AvatarModel } from './model.ts';
import { deleteAvatar, readAvatar, saveAvatar, type SavedAvatar } from './store.ts';

export class AvatarController {

	private current: AvatarModel | null = null;
	private file = document.getElementById( 'avatar-file' ) as HTMLInputElement;
	private upload = document.getElementById( 'avatar-upload' ) as HTMLButtonElement;
	private folder = document.getElementById( 'avatar-folder' ) as HTMLInputElement;
	private uploadFolder = document.getElementById( 'avatar-upload-folder' ) as HTMLButtonElement;
	private reset = document.getElementById( 'avatar-reset' ) as HTMLButtonElement;
	private status = document.getElementById( 'avatar-status' )!;
	private busy = false;

	constructor( private scene: THREE.Scene, private eyeHeight: number ) {

		this.upload.addEventListener( 'click', () => this.file.click() );
		this.uploadFolder.addEventListener( 'click', () => this.folder.click() );
		for ( const input of [ this.file, this.folder ] ) input.addEventListener( 'change', () => {

			const files = Array.from( input.files || [] );
			input.value = '';
			if ( ! files.length ) return;
			void this.run( async () => {

				try {

					await this.install( selectAvatarFiles( files ), true );

				} catch ( error ) {

					this.status.textContent = `Модель не загружена: ${error instanceof Error ? error.message : String( error )}`;

				}

			} );

		} );
		this.reset.addEventListener( 'click', () => void this.run( () => this.remove() ) );
		void this.run( () => this.restore() );

	}

	get heading() { return this.current ? this.current.group.rotation.y - Math.PI : 0; }

	setFirstPerson( value: boolean ) { this.current?.setFirstPerson( value ); }

	get active() { return this.current !== null; }

	update( dt: number, frame: AvatarFrame ) { this.current?.update( dt, frame ); }

	private setBusy( busy: boolean ) {

		this.busy = busy;
		this.file.disabled = busy;
		this.upload.disabled = busy;
		this.folder.disabled = busy;
		this.uploadFolder.disabled = busy;
		this.reset.disabled = busy || ! this.current;

	}

	private async run( operation: () => Promise<void> ) {

		if ( this.busy ) return;
		this.setBusy( true );
		try {

			await operation();

		} finally {

			this.setBusy( false );

		}

	}

	private async restore() {

		let saved: SavedAvatar | undefined;
		try {

			saved = await readAvatar();

		} catch {

			this.status.textContent = 'Хранилище недоступно. Можно загрузить модель на эту сессию.';
			return;

		}
		if ( saved ) await this.install( saved, false );

	}

	private async install( source: SavedAvatar, persist: boolean ) {

		const { name, blob, resources, path } = source;

		this.status.textContent = 'Загрузка модели…';
		let next: AvatarModel;
		try {

			next = await loadAvatar( blob, this.eyeHeight, { resources, path } );

		} catch ( error ) {

			this.status.textContent = `Модель не загружена: ${error instanceof Error ? error.message : String( error )}`;
			return;

		}

		this.current?.dispose();
		this.current = next;
		next.group.visible = false;
		this.scene.add( next.group );
		this.status.textContent = `Модель: ${name}`;
		if ( persist ) {

			try {

				const copy = ( value: Blob ) => new Blob( [ value ], { type: value.type } );
				await saveAvatar( {
					name, path, blob: copy( blob ),
					resources: resources?.map( ( resource ) => ( { path: resource.path, blob: copy( resource.blob ) } ) ),
				} );

			} catch {

				this.status.textContent += ' · Не удалось сохранить: модель доступна до закрытия страницы.';

			}

		}

	}

	private async remove() {

		this.current?.dispose();
		this.current = null;
		this.status.textContent = 'Стандартные руки героя.';
		try {

			await deleteAvatar();

		} catch {

			this.status.textContent += ' Сохранённую модель удалить не удалось: она может вернуться при перезагрузке.';

		}

	}

}
