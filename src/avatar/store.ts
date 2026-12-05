import type { AvatarSource } from './files.ts';

export type SavedAvatar = AvatarSource;

const DATABASE = 'skystreet-avatar';
const STORE = 'avatar';
const CURRENT = 'current';

async function transact<T>( mode: IDBTransactionMode, action: ( store: IDBObjectStore ) => IDBRequest<T> ): Promise<T> {

	const db = await new Promise<IDBDatabase>( ( resolve, reject ) => {

		const request = indexedDB.open( DATABASE, 1 );
		request.onupgradeneeded = () => request.result.createObjectStore( STORE );
		request.onsuccess = () => resolve( request.result );
		request.onerror = () => reject( request.error );

	} );
	try {

		return await new Promise<T>( ( resolve, reject ) => {

			const tx = db.transaction( STORE, mode );
			const request = action( tx.objectStore( STORE ) );
			tx.oncomplete = () => resolve( request.result );
			tx.onabort = () => reject( tx.error || new Error( 'Операция с хранилищем модели прервана.' ) );

		} );

	} finally {

		db.close();

	}

}

export const readAvatar = () => transact<SavedAvatar | undefined>( 'readonly', ( store ) => store.get( CURRENT ) );
export const saveAvatar = ( value: SavedAvatar ) => transact( 'readwrite', ( store ) => store.put( value, CURRENT ) );
export const deleteAvatar = () => transact( 'readwrite', ( store ) => store.delete( CURRENT ) );
